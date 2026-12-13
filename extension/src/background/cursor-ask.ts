import {
  evaluateCursorPrivacy,
  needsCursorScreenshot,
  sanitizeCursorAnswer,
  sanitizeCursorFills,
  type CursorAskClientMessage,
  type CursorAskResult,
  type CursorFieldFill,
  type CursorFormField,
  type CursorHoverInfo,
  type CursorPointTarget,
} from "../../../shared/cursor-ask.js";
import type { PageContext } from "../../../shared/protocol.js";

const REQUEST_TIMEOUT_MS = 24_000;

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

interface CropRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface CursorAskUiReply {
  ok: boolean;
  needsConsent?: boolean;
  reason?: string;
  action?: "answer" | "fill" | "task";
  lead?: string;
  reply?: string;
  fills?: CursorFieldFill[];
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

function normalizeFormFields(raw: unknown): CursorFormField[] {
  if (!Array.isArray(raw)) return [];
  const out: CursorFormField[] = [];

  for (const item of raw.slice(0, 30)) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const fieldId = typeof f.fieldId === "string" ? f.fieldId.slice(0, 40) : "";
    const label = typeof f.label === "string" ? f.label.slice(0, 120) : "";
    const kind = f.kind === "select" || f.kind === "checkbox" ? f.kind : "text";
    const currentValue = typeof f.currentValue === "string" ? f.currentValue.slice(0, 300) : "";
    if (!fieldId) continue;
    const options = Array.isArray(f.options)
      ? f.options.filter((o): o is string => typeof o === "string").map((o) => o.slice(0, 120)).slice(0, 25)
      : undefined;
    out.push({ fieldId, label, kind, currentValue, ...(options?.length ? { options } : {}) });
  }

  return out;
}

function normalizeTargets(raw: unknown): CursorPointTarget[] {
  if (!Array.isArray(raw)) return [];
  const out: CursorPointTarget[] = [];

  for (const item of raw.slice(0, 3)) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const index = typeof t.index === "number" && Number.isFinite(t.index) ? Math.max(1, Math.min(3, Math.round(t.index))) : out.length + 1;
    const kind = t.kind === "region" ? "region" : "block";
    const label = typeof t.label === "string" && t.label.trim() ? t.label.trim().slice(0, 120) : kind === "region" ? "框选画面" : "网页区块";
    const text = typeof t.text === "string" ? t.text.slice(0, 6000) : "";
    const fields = normalizeFormFields(t.fields);
    out.push({ index, kind, label, text, ...(fields.length ? { fields } : {}) });
  }

  return out;
}

function normalizeCropRegion(raw: unknown): CropRegion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const x = typeof r.x === "number" ? r.x : NaN;
  const y = typeof r.y === "number" ? r.y : NaN;
  const width = typeof r.width === "number" ? r.width : NaN;
  const height = typeof r.height === "number" ? r.height : NaN;
  const viewportWidth = typeof r.viewportWidth === "number" ? r.viewportWidth : NaN;
  const viewportHeight = typeof r.viewportHeight === "number" ? r.viewportHeight : NaN;

  if (![x, y, width, height, viewportWidth, viewportHeight].every(Number.isFinite)) return null;
  if (width < 8 || height < 8 || viewportWidth < 40 || viewportHeight < 40) return null;

  return { x, y, width, height, viewportWidth, viewportHeight };
}

async function cropCapturedDataUrl(dataUrl: string, region: CropRegion): Promise<string | undefined> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(blob);
    const sx = bitmap.width / region.viewportWidth;
    const sy = bitmap.height / region.viewportHeight;
    const pad = 18;
    const left = Math.max(0, Math.round((region.x - pad) * sx));
    const top = Math.max(0, Math.round((region.y - pad) * sy));
    const width = Math.max(16, Math.min(bitmap.width - left, Math.round((region.width + pad * 2) * sx)));
    const height = Math.max(16, Math.min(bitmap.height - top, Math.round((region.height + pad * 2) * sy)));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");

    if (!ctx) {
      bitmap.close();

      return undefined;
    }

    ctx.drawImage(bitmap, left, top, width, height, 0, 0, width, height);
    bitmap.close();
    const outBlob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.86 });
    const buf = new Uint8Array(await outBlob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]!);

    return btoa(binary);
  } catch {
    return undefined;
  }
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
      return { ok: false, error: "当前页面暂不支持原地指认。" };
    }

    const question = typeof raw.question === "string" ? raw.question.trim() : "";

    if (!question || question.length > 2000) {
      return { ok: false, error: "问题需要在 1–2000 字之间。" };
    }

    const hover = normalizeHover(raw.hover);
    const targets = normalizeTargets(raw.targets);
    const cropRegion = normalizeCropRegion(raw.cropRegion);
    const scopedByUser = targets.length > 0;
    const allowSensitive = raw.allowSensitive === true;

    let probe: SnapshotProbe = { snapshot: "", validRefs: [], hasPasswordInput: false, visibleTextSample: "" };

    if (!scopedByUser) {
      try {
        probe = await probeTab(tabId);
      } catch {
        return { ok: false, error: "没能读取当前页面，请刷新后再试。" };
      }
    }

    const scopedText = targets.map((t) => t.text).join("\n").slice(0, 6000);
    const privacy = evaluateCursorPrivacy({
      url,
      hasPasswordInput: scopedByUser ? raw.hasPasswordInScope === true : probe.hasPasswordInput,
      visibleTextSample: scopedByUser ? scopedText : probe.visibleTextSample,
      scopedByUser,
    });

    if (privacy.blocked && !allowSensitive) {
      return { ok: false, needsConsent: true, reason: privacy.reason };
    }

    let imageBase64: string | undefined;
    const hasRegionTarget = Boolean(cropRegion) || targets.some((t) => t.kind === "region");

    if (needsCursorScreenshot({ question, hover, hasRegionTarget })) {
      try {
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 84 });

        if (cropRegion) {
          imageBase64 = await cropCapturedDataUrl(dataUrl, cropRegion);
        }

        if (!imageBase64 && dataUrl.startsWith("data:image/jpeg;base64,")) {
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
      snapshot: scopedByUser ? "" : probe.snapshot.slice(0, 15_000),
      ...(targets.length ? { targets } : {}),
      ...(imageBase64 ? { imageBase64, imageMimeType: "image/jpeg" as const } : {}),
    });

    if (!result.ok) {
      return { ok: false, error: result.error || "这次没有问通，请重试。" };
    }

    if (result.action === "fill") {
      const allowed = new Set(targets.flatMap((t) => (t.fields ?? []).map((f) => f.fieldId)));
      const fills = sanitizeCursorFills(result.fills, allowed);

      if (fills.length > 0) {
        return {
          ok: true,
          action: "fill",
          ...(result.lead ? { lead: result.lead } : {}),
          reply: result.reply || `已填好 ${fills.length} 项内容，请核对后提交。`,
          fills,
          usedImage: Boolean(imageBase64),
        };
      }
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

      return {
        ok: true,
        action: "answer",
        ...(result.lead ? { lead: result.lead } : {}),
        reply: stripped.reply,
        pointedRef: null,
        pointedRect: null,
        label: null,
        usedImage: Boolean(imageBase64),
      };
    }

    return {
      ok: true,
      action: "answer",
      ...(result.lead ? { lead: result.lead } : {}),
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
