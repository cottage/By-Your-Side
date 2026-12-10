import { createElement as icon, ArrowUp, Crosshair, Eraser, PanelRight, ShieldAlert, X } from "lucide";
import type { CursorHoverInfo } from "../../../shared/cursor-ask.js";
import { OVERLAY_ATTR } from "../shared/overlay.js";
import { syncColorTone } from "../shared/color-tone.js";
import { isEditableTarget } from "../shared/ask-selection.js";
import { PAPER_TOKENS } from "./ask-styles.js";
import { extensionAlive } from "./alive.js";

const HOST_ATTR = "data-sideagent-cursor-ask";
const CARD_WIDTH = 336;
const MARGIN = 12;

type Phase = "compose" | "loading" | "consent" | "answer" | "task" | "error";

interface CursorAskStateView {
  open: boolean;
  phase: Phase | null;
  hover: CursorHoverInfo;
  question: string;
  reply: string;
  pointedRef: string | null;
  label: string | null;
  usedImage: boolean;
  needsConsent: boolean;
  reason: string;
  rect: { x: number; y: number; width: number; height: number } | null;
}

const STYLES = `${PAPER_TOKENS}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.card {
  position: fixed;
  z-index: 2147483645;
  width: ${CARD_WIDTH}px;
  max-width: calc(100vw - 24px);
  padding: 10px 12px;
  background: var(--ink);
  color: var(--ink-fg);
  border: 1px solid var(--ink-rule);
  border-radius: var(--r-outer);
  box-shadow: var(--shadow);
  font: var(--t-ui)/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif;
  -webkit-font-smoothing: antialiased;
  pointer-events: auto;
  animation: ca-in .14s var(--ease-out);
}
@keyframes ca-in { from { opacity: 0; transform: translateY(4px) scale(.98); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .card { animation: none; } }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.ctx { display: inline-flex; align-items: center; gap: 5px; min-width: 0; font-size: var(--t-meta); color: var(--ink-mute); }
.ctx span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ctx svg { width: 13px; height: 13px; flex: none; color: var(--pen); }
.icon-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; border: 0; border-radius: var(--r-small);
  background: transparent; color: var(--ink-mute); cursor: pointer; flex: none;
  transition: background-color .15s, color .15s;
}
.icon-btn:hover { background: var(--ink-hover); color: var(--ink-fg); }
.icon-btn svg { width: 14px; height: 14px; }
.form { display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 10px; border-radius: var(--r-inner); background: var(--ink-raised); border: 1px solid var(--ink-rule); }
.form:focus-within { border-color: var(--pen-soft); }
.input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ink-fg); font: inherit; outline: none; }
.input::placeholder { color: var(--ink-mute); }
.send {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border: 0; border-radius: var(--r-small);
  background: var(--ink-fg); color: var(--ink); cursor: pointer; flex: none;
  transition: opacity .15s, transform .12s var(--ease-out);
}
.send:disabled { opacity: .3; cursor: default; }
.send:active:not(:disabled) { transform: scale(.94); }
.send svg { width: 14px; height: 14px; }
.status { display: flex; align-items: center; gap: 8px; padding: 6px 2px; font-size: var(--t-ui); color: var(--ink-fg-2); }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--pen); animation: ca-pulse 1s ease-in-out infinite; }
@keyframes ca-pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .dot { animation: none; opacity: 1; } }
.consent { display: flex; flex-direction: column; gap: 8px; }
.consent-msg { display: flex; align-items: flex-start; gap: 8px; font-size: var(--t-ui); color: var(--ink-fg); line-height: 1.45; }
.consent-msg svg { width: 16px; height: 16px; color: var(--warn); flex: none; margin-top: 2px; }
.actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
.btn {
  display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px;
  border: 1px solid var(--ink-rule); border-radius: var(--r-small);
  background: var(--ink-raised); color: var(--ink-fg); font-size: var(--t-meta); cursor: pointer;
}
.btn:hover { background: var(--ink-hover); }
.btn.primary { border-color: transparent; background: var(--ink-fg); color: var(--ink); font-weight: 500; }
.btn svg { width: 13px; height: 13px; }
.reply { font-size: var(--t-ui); color: var(--ink-fg); line-height: 1.55; margin-bottom: 8px; word-break: break-word; }
.reply.err { color: var(--warn); }
.meta { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-top: 6px; border-top: 1px solid var(--ink-rule); margin-top: 8px; }
.badge { font-size: var(--t-tiny); color: var(--ink-mute); }
.tools { display: flex; align-items: center; gap: 4px; }
.tool {
  display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 7px;
  border: 0; border-radius: var(--r-small); background: transparent;
  color: var(--ink-mute); font-size: var(--t-tiny); cursor: pointer;
}
.tool:hover { background: var(--ink-hover); color: var(--ink-fg); }
.tool svg { width: 12px; height: 12px; }
`;

function describeElement(el: Element | null, x: number, y: number): CursorHoverInfo {
  if (!el || el.closest(`[${OVERLAY_ATTR}]`) || el.closest(`[${HOST_ATTR}]`)) {
    return { x, y, tag: "body", text: "" };
  }

  const tag = el.tagName.toLowerCase();
  const label = (el.getAttribute("aria-label") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const text = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);

  return { x, y, tag, text, ...(label ? { label } : {}) };
}

function hoverCaption(h: CursorHoverInfo): string {
  const tag = h.tag.toLowerCase();

  if (tag === "canvas" || tag === "svg") return "指向：图表区域";
  if (tag === "img") return h.label ? `指向：${h.label}` : "指向：图片";
  const short = (h.label || h.text).slice(0, 18);

  return short ? `指向：${short}` : "指向：当前位置";
}

export function installCursorAsk() {
  let pointer: CursorHoverInfo = { x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 3), tag: "body", text: "" };
  let phase: Phase | "closed" | "loading_while_closed" = "closed";
  const isOpen = () => phase !== "closed" && phase !== "loading_while_closed";
  let question = "";
  let reply = "";
  let pointedRef: string | null = null;
  let pointedRect: { x: number; y: number; width: number; height: number } | null = null;
  let label: string | null = null;
  let usedImage = false;
  let consentReason: string | null = null;
  let reqSeq = 0;

  let host: HTMLDivElement | null = null;
  let card: HTMLDivElement | null = null;

  const updatePointer = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    pointer = describeElement(hit, Math.round(x), Math.round(y));
  };

  let moveRaf = 0;
  let lastClientX = pointer.x;
  let lastClientY = pointer.y;

  addEventListener("pointermove", (e) => {
    if (!e.isTrusted) return;
    lastClientX = e.clientX;
    lastClientY = e.clientY;

    if (moveRaf) return;
    moveRaf = requestAnimationFrame(() => {
      moveRaf = 0;
      if (!isOpen()) updatePointer(lastClientX, lastClientY);
    });
  }, { passive: true });

  const ensureHost = () => {
    if (host?.isConnected && card) return;
    host = document.createElement("div");
    host.setAttribute(HOST_ATTR, "");
    host.setAttribute(OVERLAY_ATTR, "cursor-ask");
    syncColorTone(host);
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLES;
    card = document.createElement("div");
    card.className = "card";
    card.hidden = true;
    shadow.append(style, card);
    document.documentElement.append(host);
  };

  const placeCard = () => {
    if (!card || card.hidden) return;
    const w = card.offsetWidth || CARD_WIDTH;
    const h = card.offsetHeight || 110;
    const clamp = (x: number, y: number) => ({
      left: Math.max(MARGIN, Math.min(x, innerWidth - w - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, innerHeight - h - MARGIN)),
    });

    if (pointedRect) {
      const pad = 26;
      const avoid = { left: pointedRect.x - pad, top: pointedRect.y - pad, right: pointedRect.x + pointedRect.width + pad, bottom: pointedRect.y + pointedRect.height + pad };
      const candidates = [
        clamp(pointedRect.x, avoid.top - h - 6),
        clamp(avoid.left - w - 8, pointedRect.y + pointedRect.height / 2 - h / 2),
        clamp(pointedRect.x, avoid.bottom + 8),
        clamp(avoid.right + 8, pointedRect.y + pointedRect.height / 2 - h / 2),
      ];
      const clear = (p: { left: number; top: number }) =>
        p.left + w <= avoid.left || p.left >= avoid.right || p.top + h <= avoid.top || p.top >= avoid.bottom;
      const chosen = candidates.find(clear) ?? candidates[0]!;
      card.style.left = `${Math.round(chosen.left)}px`;
      card.style.top = `${Math.round(chosen.top)}px`;

      return;
    }

    const preferBelow = pointer.y + 16 + h <= innerHeight - MARGIN;
    const pos = clamp(pointer.x + 14, preferBelow ? pointer.y + 16 : pointer.y - h - 14);
    card.style.left = `${Math.round(pos.left)}px`;
    card.style.top = `${Math.round(pos.top)}px`;
  };

  const close = (clearMarks = false) => {
    reqSeq++;
    phase = "closed";
    consentReason = null;

    if (card) card.hidden = true;
    if (clearMarks && extensionAlive()) {
      pointedRef = null;
      label = null;
      void chrome.runtime.sendMessage({ type: "cursor_ask_clear" }).catch(() => {});
    }
  };

  const submit = async (q: string, allowSensitive = false) => {
    const trimmed = q.trim();

    if (!trimmed || !extensionAlive()) return;
    const seq = ++reqSeq;
    question = trimmed;
    consentReason = null;
    phase = isOpen() ? "loading" : "loading_while_closed";
    render();

    try {
      const res = (await chrome.runtime.sendMessage({
        type: "cursor_ask_submit",
        question: trimmed,
        hover: pointer,
        allowSensitive,
      })) as Record<string, unknown> | undefined;

      if (seq !== reqSeq || !isOpen()) return;

      if (res?.needsConsent === true) {
        phase = "consent";
        consentReason = typeof res.reason === "string" ? res.reason : "敏感页面默认不外发页面文字和截图。";
        render();

        return;
      }

      if (!res || res.ok !== true) {
        phase = "error";
        reply = typeof res?.error === "string" ? res.error : "这次没有问通，请重试。";
        render();

        return;
      }

      reply = typeof res.reply === "string" ? res.reply : "";
      pointedRef = typeof res.pointedRef === "string" ? res.pointedRef : null;
      const pr = res.pointedRect && typeof res.pointedRect === "object" ? (res.pointedRect as Record<string, unknown>) : null;
      pointedRect = pr && typeof pr.x === "number" && typeof pr.y === "number" && typeof pr.width === "number" && typeof pr.height === "number"
        ? { x: pr.x, y: pr.y, width: pr.width, height: pr.height }
        : null;
      label = typeof res.label === "string" ? res.label : null;
      usedImage = res.usedImage === true;
      phase = res.action === "task" ? "task" : "answer";
      render();
    } catch {
      if (seq !== reqSeq || !isOpen()) return;
      phase = "error";
      reply = "扩展连接已断开，请刷新页面后重试。";
      render();
    }
  };

  const renderForm = (placeholder: string, initial = "") => {
    const form = document.createElement("form");
    form.className = "form";
    const input = document.createElement("input");
    input.className = "input";
    input.type = "text";
    input.placeholder = placeholder;
    input.value = initial;
    const send = document.createElement("button");
    send.type = "submit";
    send.className = "send";
    send.setAttribute("aria-label", "发送");
    send.disabled = !initial.trim();
    send.append(icon(ArrowUp));
    input.addEventListener("input", () => { send.disabled = !input.value.trim(); });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (input.value.trim()) void submit(input.value);
    });
    form.append(input, send);

    return { form, input };
  };

  const render = () => {
    ensureHost();

    if (!card || !isOpen()) return;
    card.hidden = false;
    card.replaceChildren();

    const head = document.createElement("div");
    head.className = "head";
    const ctx = document.createElement("div");
    ctx.className = "ctx";
    ctx.append(icon(Crosshair));
    const ctxText = document.createElement("span");
    ctxText.textContent = hoverCaption(pointer);
    ctx.append(ctxText);
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-btn";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.append(icon(X));
    closeBtn.addEventListener("click", () => close(false));
    head.append(ctx, closeBtn);
    card.append(head);

    if (phase === "compose") {
      const { form, input } = renderForm("问问鼠标这里…");
      card.append(form);
      placeCard();
      requestAnimationFrame(() => input.focus());

      return;
    }

    if (phase === "loading") {
      const status = document.createElement("div");
      status.className = "status";
      const dot = document.createElement("span");
      dot.className = "dot";
      const txt = document.createElement("span");
      txt.textContent = "正在查看这一页…";
      status.append(dot, txt);
      card.append(status);
      placeCard();

      return;
    }

    if (phase === "consent") {
      const box = document.createElement("div");
      box.className = "consent";
      const msg = document.createElement("div");
      msg.className = "consent-msg";
      msg.append(icon(ShieldAlert));
      const text = document.createElement("span");
      text.textContent = consentReason;
      msg.append(text);
      const actions = document.createElement("div");
      actions.className = "actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn";
      cancel.textContent = "取消";
      cancel.addEventListener("click", () => close(false));
      const allow = document.createElement("button");
      allow.type = "button";
      allow.className = "btn primary";
      allow.textContent = "本次允许读取";
      allow.addEventListener("click", () => void submit(question, true));
      actions.append(cancel, allow);
      box.append(msg, actions);
      card.append(box);
      placeCard();

      return;
    }

    const body = document.createElement("div");
    body.className = phase === "error" ? "reply err" : "reply";
    body.textContent = reply;
    card.append(body);

    const { form } = renderForm("继续追问…");
    card.append(form);

    const meta = document.createElement("div");
    meta.className = "meta";
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = phase === "task"
      ? "后台处理中"
      : pointedRef
        ? (usedImage ? "已圈出 · 已读图" : "已圈出")
        : (usedImage ? "已读图" : "静音文字");
    const tools = document.createElement("div");
    tools.className = "tools";

    if (pointedRef || phase === "task") {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "tool";
      clear.append(icon(Eraser), document.createTextNode("清圈"));
      clear.addEventListener("click", () => {
        pointedRef = null;
        pointedRect = null;
        label = null;
        void chrome.runtime.sendMessage({ type: "cursor_ask_clear" }).catch(() => {});
        render();
      });
      tools.append(clear);
    }

    const panel = document.createElement("button");
    panel.type = "button";
    panel.className = "tool";
    panel.append(icon(PanelRight), document.createTextNode("侧栏"));
    panel.addEventListener("click", () => {
      void chrome.runtime.sendMessage({ type: "cursor_ask_open_panel" }).catch(() => {});
      close(false);
    });
    tools.append(panel);
    meta.append(badge, tools);
    card.append(meta);
    placeCard();
  };

  const openAt = (x?: number, y?: number) => {
    if (typeof x === "number" && typeof y === "number") updatePointer(x, y);
    else updatePointer(lastClientX, lastClientY);
    phase = "compose";
    question = "";
    reply = "";
    pointedRef = null;
    pointedRect = null;
    consentReason = null;
    render();
  };

  addEventListener("keydown", (e) => {
    if (!e.isTrusted) return;

    if (e.key === "Escape" && isOpen()) {
      e.preventDefault();
      e.stopPropagation();
      close(false);

      return;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === "Slash" && !isEditableTarget(e.target)) {
      e.preventDefault();
      openAt();
    }
  }, true);

  addEventListener("pointerdown", (e) => {
    if (!isOpen() || !host) return;
    const path = e.composedPath();

    if (!path.includes(host)) close(false);
  }, true);

  const ns = (window.__sideagent ??= {});
  ns.openCursorAsk = (x?: number, y?: number) => openAt(x, y);
  ns.submitCursorAsk = (q: string, allowSensitive?: boolean) => submit(q, allowSensitive === true);
  ns.cursorAskState = (): CursorAskStateView => {
    const r = isOpen() && card && !card.hidden ? card.getBoundingClientRect() : null;

    return {
      open: isOpen(),
      phase: phase === "closed" ? null : phase === "loading_while_closed" ? "loading" : phase,
      hover: pointer,
      question,
      reply,
      pointedRef,
      label,
      usedImage,
      needsConsent: consentReason !== null,
      reason: consentReason ?? "",
      rect: r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null,
    };
  };

  return { openAt, close };
}
