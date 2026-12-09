import {
  evaluateCursorPrivacy,
  needsCursorScreenshot,
  sanitizeCursorAnswer,
  type CursorAskClientMessage,
  type CursorAskResult,
  type CursorHoverInfo,
} from "../../../shared/cursor-ask.js";
import type { PageContext } from "../../../shared/protocol.js";

const REQUEST_TIMEOUT_MS = 22_000;

interface Dependencies {
  send: (message: CursorAskClientMessage) => boolean;
  conversationForWindow: (windowId: number) => string;
  act: (conversationId: string, text: string, context: PageContext) => Promise<boolean>;
  openPanel: (tab: chrome.tabs.Tab) => Promise<void>;
}

interface SnapshotProbe {
  snapshot: string;
  validRefs: string[];
  hasPasswordInput: boolean;
  visibleTextSample: string;
}

export interface CursorAskUiReply {
  ok: boolean;
  needsConsent?: boolean;
  reason?: string;
  action?: "answer" | "task";
  reply?: string;
  pointedRef?: string | null;
  pointedRect?: { x: number; y: number; width: number; height: number } | null;
  label?: string | null;
  usedImage?: boolean;
  error?: string;
}

function normalizeHover(raw: unknown): CursorHoverInfo {
  const h = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  return {
    x: typeof h.x === "number" && Number.isFinite(h.x) ? Math.round(h.x) : 0,
    y: typeof h.y === "number" && Number.isFinite(h.y) ? Math.round(h.y) : 0,
    tag: typeof h.tag === "string" ? h.tag.slice(0, 40) : "body",
    text: typeof h.text === "string" ? h.text.slice(0, 200) : "",
    ...(typeof h.label === "string" && h.label.trim() ? { label: h.label.trim().slice(0, 100) } : {}),
  };
}

async function probeTab(tabId: number): Promise<SnapshotProbe> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content-snapshot.js", "content-cursor.js"] });
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const snapshot = window.__sideagent?.snapshot?.("viewport") ?? "";
      const refs = window.__sideagent?.refs;
      const validRefs = refs ? [...refs.keys()].map(String) : [];
      const pwds = [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')];
      const hasPasswordInput = pwds.some((el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();

        return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && r.height > 0;
      });
      const visibleTextSample = (document.body?.innerText ?? "").slice(0, 6000);

      return { snapshot, validRefs, hasPasswordInput, visibleTextSample };
    },
  });

  return results[0]?.result ?? { snapshot: "", validRefs: [], hasPasswordInput: false, visibleTextSample: "" };
}

async function markRefInTab(
  tabId: number,
  ref: string | null,
  label: string | null,
): Promise<{ marked: boolean; rect: { x: number; y: number; width: number; height: number } | null }> {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    args: [ref, label],
    func: (refId: string | null, tagLabel: string | null) => {
      window.__sideagent?.cursor?.clearMarks?.();

      if (!refId) return { marked: false, rect: null };
      const el = window.__sideagent?.refs?.get(Number(refId));

      if (!el || !el.isConnected) return { marked: false, rect: null };
      const r = el.getBoundingClientRect();

      if (!r.width && !r.height) return { marked: false, rect: null };
      const rect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      window.__sideagent?.cursor?.mark?.(
        rect,
        tagLabel || undefined,
        `@${refId}`,
        undefined,
        { style: "sketch" },
        el,
      );

      return { marked: true, rect };
    },
  });

  return results[0]?.result ?? { marked: false, rect: null };
}

async function setTabGlow(tabId: number, on: boolean): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [on],
    func: (active: boolean) => {
      window.__sideagent?.cursor?.setGlow?.(active);
    },
  }).catch(() => {});
}

export function installCursorAsk(deps: Dependencies) {
  const pending = new Map<string, (result: CursorAskResult) => void>();

  const askModel = (message: CursorAskClientMessage): Promise<CursorAskResult> =>
    new Promise((resolve) => {
      const done = (result: CursorAskResult) => {
        clearTimeout(timer);
        pending.delete(message.requestId);
        resolve(result);
      };
      const timer = setTimeout(() => {
        done({ type: "cursor_ask_result", requestId: message.requestId, ok: false, reply: "", error: "等待回答超时，请重试。" });
      }, REQUEST_TIMEOUT_MS);
      pending.set(message.requestId, done);

      if (!deps.send(message)) {
        done({ type: "cursor_ask_result", requestId: message.requestId, ok: false, reply: "", error: "助手尚未连上，请先连接模型。" });
      }
    });

  const handleSubmit = async (
    tab: chrome.tabs.Tab,
    raw: Record<string, unknown>,
  ): Promise<CursorAskUiReply> => {
    const tabId = tab.id;
    const url = tab.url ?? "";

    if (tabId === undefined || !/^https?:/.test(url)) {
      return { ok: false, error: "当前页面暂不支持原地提问。" };
    }

    const question = typeof raw.question === "string" ? raw.question.trim() : "";

    if (!question || question.length > 2000) {
      return { ok: false, error: "问题需要在 1–2000 字之间。" };
    }

    const hover = normalizeHover(raw.hover);
    const allowSensitive = raw.allowSensitive === true;

    let probe: SnapshotProbe;

    try {
      probe = await probeTab(tabId);
    } catch {
      return { ok: false, error: "没能读取当前页面，请刷新后再试。" };
    }

    const privacy = evaluateCursorPrivacy({
      url,
      hasPasswordInput: probe.hasPasswordInput,
      visibleTextSample: probe.visibleTextSample,
    });

    if (privacy.blocked && !allowSensitive) {
      return { ok: false, needsConsent: true, reason: privacy.reason };
    }

    let imageBase64: string | undefined;

    if (needsCursorScreenshot({ question, hover })) {
      try {
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 80 });

        if (dataUrl.startsWith("data:image/jpeg;base64,")) {
          imageBase64 = dataUrl.slice("data:image/jpeg;base64,".length);
        }
      } catch {
        imageBase64 = undefined;
      }
    }

    const conversationId = deps.conversationForWindow(tab.windowId);
    const requestId = crypto.randomUUID();
    const result = await askModel({
      type: "cursor_ask_request",
      requestId,
      conversationId,
      question,
      url,
      title: tab.title ?? "",
      hover,
      snapshot: probe.snapshot.slice(0, 15_000),
      ...(imageBase64 ? { imageBase64, imageMimeType: "image/jpeg" as const } : {}),
    });

    if (!result.ok) {
      return { ok: false, error: result.error || "这次没有问通，请重试。" };
    }

    if (result.action === "task") {
      const goal = result.taskSummary || question;
      const context: PageContext = { tabId, title: tab.title ?? "", url };
      const handed = await deps.act(conversationId, goal, context);

      if (handed) {
        await setTabGlow(tabId, true);

        return { ok: true, action: "task", reply: result.reply || "已交给后台处理，你可以继续看网页。", usedImage: Boolean(imageBase64) };
      }

      return { ok: false, error: "后台任务没能启动，请先连接模型。" };
    }

    const sanitized = sanitizeCursorAnswer({
      reply: result.reply,
      ref: result.ref,
      label: result.label,
      validRefs: new Set(probe.validRefs),
    });
    const markResult = sanitized.ref
      ? await markRefInTab(tabId, sanitized.ref, sanitized.label).catch(() => ({ marked: false, rect: null }))
      : { marked: false, rect: null };

    if (!markResult.marked && sanitized.ref) {
      const stripped = sanitizeCursorAnswer({ reply: sanitized.reply, ref: null, label: null, validRefs: new Set() });

      return { ok: true, action: "answer", reply: stripped.reply, pointedRef: null, pointedRect: null, label: null, usedImage: Boolean(imageBase64) };
    }

    return {
      ok: true,
      action: "answer",
      reply: sanitized.reply,
      pointedRef: markResult.marked ? sanitized.ref : null,
      pointedRect: markResult.marked ? markResult.rect : null,
      label: markResult.marked ? sanitized.label : null,
      usedImage: Boolean(imageBase64),
    };
  };

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (!raw || typeof raw !== "object" || sender.id !== chrome.runtime.id || !sender.tab) return;
    const msg = raw as Record<string, unknown>;

    if (msg.type === "cursor_ask_submit") {
      void handleSubmit(sender.tab, msg).then(sendResponse, () => sendResponse({ ok: false, error: "这次没有问通，请重试。" }));

      return true;
    }

    if (msg.type === "cursor_ask_clear" && sender.tab.id !== undefined) {
      void markRefInTab(sender.tab.id, null, null).then(() => setTabGlow(sender.tab!.id!, false)).finally(() => sendResponse({ ok: true }));

      return true;
    }

    if (msg.type === "cursor_ask_open_panel") {
      void deps.openPanel(sender.tab).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));

      return true;
    }
  });

  return {
    receive(msg: CursorAskResult): void {
      pending.get(msg.requestId)?.(msg);
    },
  };
}
