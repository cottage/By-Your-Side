import { demonstrationPath, isDemonstratedStep, isWebDemonstration, MAX_DEMONSTRATED_STEPS, type WebDemonstration, type DemonstratedStep } from "../../../shared/demonstrated-skill.js";
import { DEMONSTRATION_PORT, type DemonstrationCapture, type DemonstrationControl, type DemonstrationPageControl, type DemonstrationUpdate } from "../shared/demonstration-messages.js";
import { isPanelUrl } from "../shared/panel-url.js";

interface Capture extends WebDemonstration {
  id: string;
  port: chrome.runtime.Port;
  mode: { phase: "recording" | "picking" }
    | { phase: "repair"; target: NonNullable<Extract<DemonstrationControl, { type: "start" }>["repair"]> };
  pending: Promise<void>;
}

export function installDemonstrations(busy: (tabId: number) => Promise<boolean>): void {
  const sessions = new Map<number, Capture>();
  const page = (tabId: number, id: string | null, pick?: true, repair?: DemonstratedStep["action"]) =>
    chrome.tabs.sendMessage(tabId, { type: "web-demonstration-page", id, pick, repair } satisfies DemonstrationPageControl, { frameId: 0 }).catch(() => false);
  const tell = (port: chrome.runtime.Port, update: DemonstrationUpdate): void => {
    try { port.postMessage(update); } catch { }
  };
  const end = (tabId: number, capture: Capture, update?: DemonstrationUpdate): void => {
    if (sessions.get(tabId) !== capture) return;
    sessions.delete(tabId);
    void page(tabId, null);
    if (update) tell(capture.port, update);
  };

  const enqueue = (tabId: number, capture: Capture, action: () => void | Promise<void>): void => {
    capture.pending = capture.pending.then(async () => {
      if (sessions.get(tabId) === capture) await action();
    }).catch(() => end(tabId, capture, { type: "error", message: "无法确认网页状态，请重新示范。" }));
  };

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== DEMONSTRATION_PORT || port.sender?.id !== chrome.runtime.id || !isPanelUrl(port.sender.url)) return;
    type PortClaim = { phase: "available" | "disconnected" }
      | { phase: "claimed"; tabId: number; capture: Capture };
    let claim: PortClaim = { phase: "available" };
    const error = (message: string) => tell(port, { type: "error", message });

    const start = async (message: Extract<DemonstrationControl, { type: "start" }>): Promise<void> => {
      const { tabId: requested, repair } = message;
      const tab = await chrome.tabs.get(requested);
      const occupied = await busy(requested);
      if (claim.phase !== "available" || sessions.has(requested) || occupied) throw new Error("这个网页正在使用，请先结束当前任务或示范。");
      const url = tab.url && new URL(tab.url);
      const startPath = url && demonstrationPath(url);
      if (!tab.active || tab.incognito || !url || !startPath || !["http:", "https:"].includes(url.protocol)) throw new Error("请在当前窗口打开要示范的网页。");

      if (repair && (!isDemonstratedStep(repair.step) || repair.step.path !== startPath || repair.site !== url.origin)) throw new Error("先打开这一步原来的网页，再点选正确位置。");
      const capture: Capture = {
        id: crypto.randomUUID(), site: url.origin, startPath, steps: [], port, pending: Promise.resolve(),
        mode: repair ? { phase: "repair", target: repair } : { phase: "recording" },
      };
      claim = { phase: "claimed", tabId: requested, capture };
      sessions.set(requested, capture);
      if (await page(requested, capture.id, repair ? true : undefined, repair?.step.action)) tell(port, { type: repair ? "picking" : "started" });
      else end(requested, capture, { type: "error", message: "网页还未准备好，请刷新网页后再试。" });
    };

    port.onMessage.addListener((message: DemonstrationControl) => {
      if (message?.type === "start" && Number.isSafeInteger(message.tabId)) {
        void start(message).catch((cause: unknown) => error(cause instanceof Error ? cause.message : String(cause)));

        return;
      }
      if (claim.phase !== "claimed" || claim.capture.mode.phase === "repair") return;
      const { tabId: targetTab, capture } = claim;
      if (message?.type === "pick") enqueue(targetTab, capture, async () => {
        capture.mode = { phase: "picking" };
        if (await page(targetTab, capture.id, true)) tell(port, { type: "picking" });
        else {
          capture.mode = { phase: "recording" };
          error("请等网页打开后，再点选结果区域。");
        }
      });
      if (message?.type === "finish") enqueue(targetTab, capture, () => {
        const demonstration = { site: capture.site, startPath: capture.startPath, steps: capture.steps };
        if (!isWebDemonstration(demonstration)) { error("请先在网页上点选要读取的结果区域。"); return; }
        end(targetTab, capture, { type: "finished", demonstration });
      });
    });

    port.onDisconnect.addListener(() => {
      const previous = claim;
      claim = { phase: "disconnected" };
      if (previous.phase === "claimed") end(previous.tabId, previous.capture);
    });
  });

  chrome.runtime.onMessage.addListener((message: DemonstrationCapture, sender) => {
    const tabId = sender.tab?.id;
    if (tabId === undefined || sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    const capture = sessions.get(tabId);
    if (!capture || !sender.url || new URL(sender.url).origin !== capture.site) return;
    if (message?.type === "web-demonstration-ready") {
      if (capture.mode.phase !== "repair") void page(tabId, capture.id, capture.mode.phase === "picking" ? true : undefined);
      return;
    }
    if (message?.id !== capture.id) return;
    enqueue(tabId, capture, async () => {
      if (message.type === "web-demonstration-blocked") {
        if (message.reason === "toggle") end(tabId, capture, { type: "error", message: "示范暂不支持复选框或单选按钮。已结束这次示范。" });
        else if (message.reason === "unsafe") end(tabId, capture, { type: "error", message: "这一步需要你亲自操作，不能加入技能。" });
        else if (capture.mode.phase === "picking") {
          capture.mode = { phase: "recording" };
          tell(capture.port, { type: "error", message: "请点一个可唯一识别的结果区域。" });
        } else end(tabId, capture, { type: "error", message: "这一步涉及提交或无法唯一定位，可以回到网页起点重新示范。" });

        return;
      }
      if (message.type !== "web-demonstration-step" || !isDemonstratedStep(message.step)) return;
      const occupied = await busy(tabId);
      if (sessions.get(tabId) !== capture) return;
      if (occupied) {
        end(tabId, capture, { type: "error", message: "助手接手了网页，示范已结束。" });
        return;
      }
      if (capture.mode.phase === "repair") {
        const repair = capture.mode.target;
        if (message.step.action === repair.step.action && message.step.path === repair.step.path) end(tabId, capture, { type: "replacement", step: message.step });

        return;
      }
      const last = capture.steps.at(-1);
      if (last?.action === "read") return;
      if (message.step.action !== "read" && capture.steps.length >= MAX_DEMONSTRATED_STEPS - 1) {
        end(tabId, capture, { type: "error", message: "示范步骤已达到上限，请把查询拆成较短的流程。" });
        return;
      }
      if (message.step.action === "read" && capture.mode.phase !== "picking") return;
      capture.steps.push(message.step);
      if (message.step.action === "read") {
        capture.mode = { phase: "recording" };
        tell(capture.port, { type: "picked" });
      }
    });
  });

  chrome.tabs.onUpdated.addListener((tabId, change) => {
    const capture = sessions.get(tabId);
    if (capture && change.url && new URL(change.url).origin !== capture.site) end(tabId, capture, { type: "error", message: "网页已离开这个网站，示范已结束。" });
  });
  chrome.tabs.onRemoved.addListener(tabId => {
    const capture = sessions.get(tabId);
    if (capture) end(tabId, capture, { type: "error", message: "示范的网页已关闭。" });
  });
}
