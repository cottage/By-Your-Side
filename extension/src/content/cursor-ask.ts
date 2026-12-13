import { createElement as icon, ArrowUp, Check, PanelRight, Plus, RotateCcw, ShieldAlert, X } from "lucide";
import type { CursorFieldFill, CursorHoverInfo, CursorPointTarget } from "../../../shared/cursor-ask.js";
import {
  DEFAULT_POINT_SHORTCUT,
  matchesPointShortcut,
  parsePointShortcut,
  POINT_MAX_TARGETS,
  POINT_SHORTCUT_KEY,
  PointSessionMachine,
  type AimCandidate,
  type LockedPointTarget,
  type PointRect,
  type PointShortcut,
} from "../../../shared/point-mode.js";
import { OVERLAY_ATTR } from "../shared/overlay.js";
import { syncColorTone } from "../shared/color-tone.js";
import { isEditableTarget } from "../shared/ask-selection.js";
import { PAPER_TOKENS } from "./ask-styles.js";
import { extensionAlive } from "./alive.js";
import {
  applyFieldFills,
  buildAimStack,
  describeBlock,
  extractEditableFields,
  rectOfElement,
  type DomAimEntry,
} from "./point-dom.js";

const HOST_ATTR = "data-sideagent-cursor-ask";
const STRIP_WIDTH = 480;
const NOTE_WIDTH = 384;
const MARGIN = 12;
const BESIDE_GAP = 36;

export interface PointHooks {
  onSingleBlockPointed?: (element: HTMLElement, text: string) => boolean;
  onSelectionShortcut?: () => boolean;
}

type UiPhase = "closed" | "aiming" | "compose" | "loading" | "consent" | "answer" | "filled" | "task" | "error";

const STYLES = `${PAPER_TOKENS}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.layer { position: fixed; inset: 0; pointer-events: none; font: var(--t-ui)/1.5 -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif; color: var(--ink-fg); -webkit-font-smoothing: antialiased; }
.catcher { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; user-select: none; -webkit-user-select: none; touch-action: none; }
.aim-box { position: fixed; border: 2.5px solid var(--pen); background: color-mix(in srgb, var(--pen) 8%, transparent); border-radius: var(--r-inner); pointer-events: none; transition: left 70ms linear, top 70ms linear, width 90ms var(--ease-out), height 90ms var(--ease-out); }
.aim-box.dashed { border-style: dashed; background: color-mix(in srgb, var(--pen) 10%, transparent); transition: none; }
.aim-tag { position: absolute; right: -2px; top: -30px; padding: 3px 10px; border-radius: 6px 6px 2px 6px; background: var(--pen); color: var(--on-pen); font-size: var(--t-meta); font-weight: 600; white-space: nowrap; box-shadow: 0 4px 12px rgba(15, 23, 42, .16); }
.aim-tag.inside { top: 6px; right: 6px; border-radius: var(--r-small); }
.pin-badge { position: absolute; left: -12px; top: -12px; width: 26px; height: 26px; border-radius: var(--r-small); background: var(--ink-fg); color: var(--ink); font-size: var(--t-ui); font-weight: 700; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(15, 23, 42, .22); }
.hud { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); padding: 6px 14px; border-radius: var(--r-inner); background: var(--ink); border: 1px solid var(--ink-rule); box-shadow: var(--shadow-bar); color: var(--ink-fg-2); font-size: var(--t-meta); white-space: nowrap; pointer-events: none; display: flex; align-items: center; gap: 10px; }
.hud b { color: var(--ink-fg); font-weight: 600; }
.strip, .note { position: fixed; pointer-events: auto; background: var(--ink); color: var(--ink-fg); box-shadow: var(--shadow); transform-origin: top left; animation: ca-in .18s var(--ease-out); }
.strip { width: min(${STRIP_WIDTH}px, calc(100vw - 24px)); padding: 8px 10px; border: 1px solid var(--ink-rule); border-radius: var(--r-outer); display: flex; flex-direction: column; gap: 7px; }
@keyframes ca-in { from { opacity: 0; transform: scale(.96) translateY(3px); } to { opacity: 1; transform: none; } }
@keyframes ca-link { from { transform: scaleX(0); opacity: 0; } to { transform: scaleX(1); opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .strip, .note, .connector, .aim-box, .fu-send { animation: none; transition: none; } }
.chips-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.ref-chip { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: var(--r-small); background: var(--ink-raised); border: 1px solid var(--ink-rule); font-size: var(--t-meta); color: var(--ink-fg); max-width: 180px; }
.ref-chip b { display: inline-flex; align-items: center; justify-content: center; width: 17px; height: 17px; border-radius: 4px; background: var(--ink-fg); color: var(--ink); font-size: 11px; flex: none; }
.ref-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fu-capsule { display: flex; align-items: center; gap: 6px; min-height: 32px; padding: 3px 5px 3px 10px; border-radius: var(--r-inner); background: var(--ink-raised); box-shadow: inset 0 0 0 1px var(--ink-rule); transition: box-shadow .15s var(--ease-out); }
.fu-capsule:focus-within { box-shadow: inset 0 0 0 1.25px var(--pen-soft); }
.fu-input { flex: 1; min-width: 0; height: 24px; padding: 0; border: 0; background: transparent; color: var(--ink-fg); font: inherit; outline: none; }
.fu-input::placeholder { color: var(--ink-mute); }
.fu-send { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 6px; border: 0; border-radius: 6px; background: var(--ink-fg); color: var(--ink); font-size: var(--t-tiny); font-weight: 600; cursor: pointer; white-space: nowrap; flex: none; transition: background-color .14s var(--ease-out), transform .12s var(--ease-out); }
.fu-send.icon-only { width: 22px; padding: 0; }
.fu-send:active:not(:disabled) { transform: scale(.94); }
.fu-send:disabled { background: color-mix(in srgb, var(--ink-mute) 26%, transparent); color: var(--ink); cursor: default; }
.fu-send svg { width: 12px; height: 12px; stroke-width: 2.2; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 26px; padding: 0 8px; border: 1px solid var(--ink-rule); border-radius: var(--r-small); background: var(--ink-raised); color: var(--ink-fg); font-size: var(--t-tiny); font-weight: 500; cursor: pointer; white-space: nowrap; flex: none; }
.btn:hover { background: var(--ink-hover); }
.btn.primary { border-color: transparent; background: var(--ink-fg); color: var(--ink); font-weight: 600; }
.btn.primary:disabled { opacity: .35; cursor: default; }
.btn.ghost { height: 24px; border-color: transparent; background: transparent; color: var(--ink-mute); padding: 0 6px; }
.btn.ghost:hover { background: var(--ink-hover); color: var(--ink-fg); }
.btn svg { width: 13px; height: 13px; }
.note { width: min(${NOTE_WIDTH}px, calc(100vw - 24px)); padding: 11px 14px 12px; border: 0; border-left: 2px solid var(--spine); border-radius: 2px var(--r-outer) var(--r-outer) 2px; display: flex; flex-direction: column; gap: 8px; }
.note-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--t-meta); color: var(--spine); }
.note-title { font-weight: 600; color: var(--spine); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lead { font-size: 13.5px; font-weight: 600; line-height: 1.58; color: var(--ink-fg); }
.lead mark { background: color-mix(in srgb, var(--mark) 36%, transparent); color: var(--ink-fg); padding: 1px 5px; border-radius: 3px; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.reply { font-size: var(--t-ui); line-height: 1.62; color: var(--ink-fg-2); word-break: break-word; }
.reply.err { color: var(--warn); }
.status { display: flex; align-items: center; gap: 8px; padding: 4px 2px; font-size: var(--t-ui); color: var(--ink-fg-2); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--spine); animation: ca-pulse 1s ease-in-out infinite; }
@keyframes ca-pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
.filled-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border-radius: var(--r-inner); background: color-mix(in srgb, #177a48 11%, var(--ink)); border: 1px solid color-mix(in srgb, #177a48 28%, transparent); font-size: var(--t-ui); color: var(--ink-fg); }
.filled-msg { display: flex; align-items: center; gap: 6px; font-weight: 500; min-width: 0; }
.filled-msg svg { width: 15px; height: 15px; color: #177a48; flex: none; }
.note-meta { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin: 2px 0 -2px; }
.connector { position: fixed; pointer-events: none; overflow: visible; transform-origin: left center; animation: ca-link .18s var(--ease-out) both; }
`;

function clampCoord(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(val, Math.max(min, max)));
}

function runShellMorph(el: HTMLElement, fromRect: DOMRect | null, prev: Animation | null): Animation | null {
  prev?.cancel();
  if (!fromRect || fromRect.width < 12 || fromRect.height < 12) return null;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  if (typeof el.animate !== "function") return null;

  const toRect = el.getBoundingClientRect();
  if (toRect.width < 12 || toRect.height < 12) return null;
  if (Math.abs(fromRect.width - toRect.width) < 4 && Math.abs(fromRect.height - toRect.height) < 4) {
    return null;
  }

  return el.animate(
    [
      { opacity: 0.88, transform: "scale(0.96) translateY(-3px)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  );
}

function splitLeadAndBody(lead: string | undefined, reply: string): { leadText: string; detailText: string } {
  if (lead && lead.trim()) {
    const cleanLead = lead.trim();
    const rest = reply.trim();

    return {
      leadText: cleanLead,
      detailText: rest && rest !== cleanLead ? rest : "",
    };
  }

  const trimmed = reply.trim();
  const match = /^([^。！？!?\n]{4,60}[。！？!?])\s*([\s\S]*)$/.exec(trimmed);

  if (match) {
    return { leadText: match[1]!.trim(), detailText: (match[2] ?? "").trim() };
  }

  return { leadText: trimmed, detailText: "" };
}

export function installCursorAsk(hooks?: PointHooks) {
  const machine = new PointSessionMachine();
  let shortcut: PointShortcut = { ...DEFAULT_POINT_SHORTCUT };
  let uiPhase: UiPhase = "closed";
  const isClosed = () => uiPhase === "closed";
  let domStack: DomAimEntry[] = [];
  const lockedElements = new Map<number, HTMLElement>();
  let externalBookedEl: HTMLElement | null = null;
  let lastPointer = { x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 3) };
  let lastHover: CursorHoverInfo = { x: lastPointer.x, y: lastPointer.y, tag: "body", text: "" };

  let question = "";
  let lead = "";
  let reply = "";
  let consentReason: string | null = null;
  let pointedRef: string | null = null;
  let label: string | null = null;
  let usedImage = false;
  let undoFill: (() => void) | null = null;
  let undone = false;
  let reqSeq = 0;

  let host: HTMLDivElement | null = null;
  let layer: HTMLDivElement | null = null;
  let catcher: HTMLDivElement | null = null;
  let framesWrap: HTMLDivElement | null = null;
  let hud: HTMLDivElement | null = null;
  let surfaceEl: HTMLDivElement | null = null;
  let connectorSvg: SVGSVGElement | null = null;
  let shellAnim: Animation | null = null;

  try {
    void chrome.storage.local.get(POINT_SHORTCUT_KEY).then((got) => {
      shortcut = parsePointShortcut(got[POINT_SHORTCUT_KEY]);
    }, () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && POINT_SHORTCUT_KEY in changes) {
        shortcut = parsePointShortcut(changes[POINT_SHORTCUT_KEY]!.newValue);
      }
    });
  } catch {
  }

  const ensureHost = () => {
    if (host?.isConnected && layer) return;
    host = document.createElement("div");
    host.setAttribute(HOST_ATTR, "");
    host.setAttribute(OVERLAY_ATTR, "cursor-ask");
    syncColorTone(host);
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLES;

    layer = document.createElement("div");
    layer.className = "layer";
    layer.hidden = true;

    framesWrap = document.createElement("div");
    connectorSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    connectorSvg.setAttribute("class", "connector");
    connectorSvg.style.display = "none";

    catcher = document.createElement("div");
    catcher.className = "catcher";
    catcher.hidden = true;

    hud = document.createElement("div");
    hud.className = "hud";
    hud.hidden = true;

    surfaceEl = document.createElement("div");
    surfaceEl.hidden = true;

    bindCatcherEvents(catcher);
    layer.append(framesWrap, connectorSvg, catcher, hud, surfaceEl);
    shadow.append(style, layer);
    document.documentElement.append(host);
  };

  const liveTargetRect = (t: LockedPointTarget): PointRect => {
    const el = lockedElements.get(t.index);

    return el?.isConnected ? rectOfElement(el) : t.rect;
  };

  const anchorRect = (): PointRect => {
    const snap = machine.snapshot();
    const last = snap.targets.at(-1);

    if (last) return liveTargetRect(last);

    return { x: lastPointer.x - 8, y: lastPointer.y - 8, width: 16, height: 16 };
  };

  const placeSurface = (mode: "strip" | "note") => {
    if (!surfaceEl || surfaceEl.hidden || !connectorSvg) return;
    connectorSvg.style.display = "none";
    const r = anchorRect();
    const boxW = surfaceEl.offsetWidth || (mode === "note" ? NOTE_WIDTH : STRIP_WIDTH);
    const boxH = surfaceEl.offsetHeight || 110;

    if (mode === "note") {
      const rightX = r.x + r.width + BESIDE_GAP;

      if (rightX + boxW + MARGIN <= innerWidth) {
        const top = clampCoord(r.y - 4, MARGIN, innerHeight - boxH - MARGIN);
        surfaceEl.style.left = `${Math.round(rightX)}px`;
        surfaceEl.style.top = `${Math.round(top)}px`;
        const lineY = Math.round(clampCoord(r.y + Math.min(48, r.height / 2), top + 16, top + boxH - 16));
        const startX = Math.round(r.x + r.width + 4);
        const width = Math.max(10, Math.round(rightX - startX));
        connectorSvg.style.display = "block";
        connectorSvg.style.left = `${startX}px`;
        connectorSvg.style.top = `${lineY - 5}px`;
        connectorSvg.setAttribute("width", String(width));
        connectorSvg.setAttribute("height", "10");
        connectorSvg.innerHTML = `<circle cx="3" cy="5" r="2.5" fill="var(--spine)" /><line x1="3" y1="5" x2="${width}" y2="5" stroke="var(--spine)" stroke-width="1.5" />`;

        return;
      }
    }

    const preferBelow = r.y + r.height + 10 + boxH <= innerHeight - MARGIN;
    const top = preferBelow ? r.y + r.height + 10 : Math.max(MARGIN, r.y - boxH - 10);
    const left = clampCoord(r.x, MARGIN, innerWidth - boxW - MARGIN);
    surfaceEl.style.left = `${Math.round(left)}px`;
    surfaceEl.style.top = `${Math.round(top)}px`;
  };

  const renderFrames = () => {
    ensureHost();
    if (!framesWrap || !layer || !hud || !catcher) return;
    framesWrap.replaceChildren();

    if (externalBookedEl?.isConnected && uiPhase === "closed") {
      layer.hidden = false;
      catcher.hidden = true;
      hud.hidden = true;
      const r = rectOfElement(externalBookedEl);
      const box = document.createElement("div");
      box.className = "aim-box";
      Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
      framesWrap.append(box);

      return;
    }

    if (uiPhase === "closed") {
      layer.hidden = true;

      return;
    }

    layer.hidden = false;
    const snap = machine.snapshot();
    catcher.hidden = uiPhase !== "aiming";

    for (const t of snap.targets) {
      const r = liveTargetRect(t);
      const box = document.createElement("div");
      box.className = t.kind === "region" ? "aim-box dashed" : "aim-box";
      Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });

      if (snap.targets.length > 1 || uiPhase === "aiming") {
        const pin = document.createElement("div");
        pin.className = "pin-badge";
        pin.textContent = String(t.index);
        box.append(pin);
      } else if (t.kind === "region") {
        const tag = document.createElement("div");
        tag.className = `aim-tag${r.y < 36 ? " inside" : ""}`;
        tag.textContent = "框选局部画面";
        box.append(tag);
      }

      framesWrap.append(box);
    }

    if (uiPhase === "aiming") {
      if (snap.dragging && snap.dragRect) {
        const dr = snap.dragRect;
        const lasso = document.createElement("div");
        lasso.className = "aim-box dashed";
        Object.assign(lasso.style, { left: `${dr.x}px`, top: `${dr.y}px`, width: `${dr.width}px`, height: `${dr.height}px` });
        const tag = document.createElement("div");
        tag.className = `aim-tag${dr.y < 36 ? " inside" : ""}`;
        tag.textContent = "松手圈定这块画面";
        lasso.append(tag);
        framesWrap.append(lasso);
      } else if (snap.aimed) {
        const ar = snap.aimed.rect;
        const aim = document.createElement("div");
        aim.className = "aim-box";
        Object.assign(aim.style, { left: `${ar.x}px`, top: `${ar.y}px`, width: `${ar.width}px`, height: `${ar.height}px` });
        const tag = document.createElement("div");
        tag.className = `aim-tag${ar.y < 36 ? " inside" : ""}`;
        tag.textContent = snap.aimed.label;
        aim.append(tag);
        framesWrap.append(aim);
      }

      hud.hidden = false;
      const moreCount = snap.targets.length;
      const wheelNote = snap.stack.length > 1 ? " · 滚轮扩缩范围" : "";
      hud.innerHTML = moreCount > 0
        ? `<span>已选 <b>${moreCount}</b> 处，请点选或拉框框定第 <b>${moreCount + 1}</b> 处${wheelNote} · Esc 返回</span>`
        : `<span><b>点一下</b>选中整块${wheelNote} · <b>按住拖动</b>框选图片局部 · Esc 退出</span>`;
    } else {
      hud.hidden = true;
    }
  };

  const clearExternalHighlight = () => {
    if (!externalBookedEl) return;
    externalBookedEl = null;
    if (uiPhase === "closed") renderFrames();
  };

  const close = (clearMarks = false) => {
    reqSeq += 1;
    machine.reset();
    domStack = [];
    lockedElements.clear();
    externalBookedEl = null;
    uiPhase = "closed";
    consentReason = null;
    undoFill = null;
    undone = false;

    if (surfaceEl) surfaceEl.hidden = true;
    if (connectorSvg) connectorSvg.style.display = "none";
    renderFrames();

    if (clearMarks && extensionAlive()) {
      pointedRef = null;
      label = null;
      void chrome.runtime.sendMessage({ type: "cursor_ask_clear" }).catch(() => {});
    }
  };

  const updateAimAt = (x: number, y: number) => {
    lastPointer = { x: Math.round(x), y: Math.round(y) };
    if (!host) ensureHost();
    const prevDisplay = catcher ? catcher.style.display : "";
    if (catcher) catcher.style.display = "none";
    const hit = document.elementFromPoint(x, y);
    if (catcher) catcher.style.display = prevDisplay;

    if (hit) {
      lastHover = {
        x: lastPointer.x,
        y: lastPointer.y,
        tag: hit.tagName.toLowerCase(),
        text: (hit.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120),
      };
    }

    domStack = buildAimStack(hit, OVERLAY_ATTR, HOST_ATTR);
    machine.hover(domStack.map((d) => d.candidate));
    renderFrames();
  };

  const submit = async (q: string, allowSensitive = false) => {
    const trimmed = q.trim();
    if (!trimmed || !extensionAlive()) return;

    const seq = ++reqSeq;
    question = trimmed;
    consentReason = null;
    undoFill = null;
    undone = false;
    uiPhase = "loading";
    renderSurface();

    const snap = machine.snapshot();
    const fieldElements = new Map<string, HTMLElement>();
    let hasPasswordInScope = false;

    const payloadTargets: CursorPointTarget[] = snap.targets.map((t) => {
      const el = lockedElements.get(t.index);

      if (t.kind === "block" && el?.isConnected) {
        const extracted = extractEditableFields(el, `t${t.index}`);
        if (extracted.hasPassword) hasPasswordInScope = true;
        for (const [fid, fel] of extracted.elements) fieldElements.set(fid, fel);

        return {
          index: t.index,
          kind: t.kind,
          label: t.label,
          text: t.text,
          ...(extracted.fields.length ? { fields: extracted.fields } : {}),
        };
      }

      return { index: t.index, kind: t.kind, label: t.label, text: t.text };
    });

    const regionTarget = snap.targets.find((t) => t.kind === "region")
      ?? snap.targets.find((t) => t.isGraphic);
    const cropRegion = regionTarget
      ? { ...liveTargetRect(regionTarget), viewportWidth: innerWidth, viewportHeight: innerHeight }
      : undefined;

    if (layer) layer.style.visibility = "hidden";
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    try {
      const res = (await chrome.runtime.sendMessage({
        type: "cursor_ask_submit",
        question: trimmed,
        hover: lastHover,
        ...(payloadTargets.length ? { targets: payloadTargets } : {}),
        ...(cropRegion ? { cropRegion } : {}),
        hasPasswordInScope,
        allowSensitive,
      })) as Record<string, unknown> | undefined;

      if (layer) layer.style.visibility = "";
      if (seq !== reqSeq || isClosed()) return;

      if (res?.needsConsent === true) {
        uiPhase = "consent";
        consentReason = typeof res.reason === "string" ? res.reason : "所选范围含敏感内容，默认不外发。";
        renderSurface();

        return;
      }

      if (!res || res.ok !== true) {
        uiPhase = "error";
        reply = typeof res?.error === "string" ? res.error : "这次没有问通，请重试。";
        renderSurface();

        return;
      }

      lead = typeof res.lead === "string" ? res.lead : "";
      reply = typeof res.reply === "string" ? res.reply : "";
      pointedRef = typeof res.pointedRef === "string" ? res.pointedRef : null;
      label = typeof res.label === "string" ? res.label : null;
      usedImage = res.usedImage === true;

      if (res.action === "fill" && Array.isArray(res.fills)) {
        const applied = applyFieldFills(res.fills as CursorFieldFill[], fieldElements);

        if (applied.appliedCount > 0) {
          undoFill = applied.undo;
          reply = reply || `已按指认填好 ${applied.appliedCount} 项内容，请核对后提交。`;
          uiPhase = "filled";
          renderSurface();

          return;
        }
      }

      uiPhase = res.action === "task" ? "task" : "answer";
      renderSurface();
    } catch {
      if (layer) layer.style.visibility = "";
      if (seq !== reqSeq || isClosed()) return;
      uiPhase = "error";
      reply = "扩展连接已断开，请刷新页面后重试。";
      renderSurface();
    }
  };

  const enterAddMore = () => {
    const next = machine.startAddTarget();
    if (next.phase !== "aiming") return;
    uiPhase = "aiming";
    if (surfaceEl) surfaceEl.hidden = true;
    if (connectorSvg) connectorSvg.style.display = "none";
    renderFrames();
  };

  const renderComposeStrip = () => {
    if (!surfaceEl) return;
    const snap = machine.snapshot();
    surfaceEl.className = "strip";
    surfaceEl.hidden = false;
    surfaceEl.replaceChildren();

    if (snap.targets.length > 0) {
      const chipsRow = document.createElement("div");
      chipsRow.className = "chips-row";

      for (const t of snap.targets) {
        const chip = document.createElement("span");
        chip.className = "ref-chip";

        if (snap.targets.length > 1) {
          const num = document.createElement("b");
          num.textContent = String(t.index);
          chip.append(num);
        }

        const txt = document.createElement("span");
        txt.textContent = t.label;
        chip.append(txt);
        chipsRow.append(chip);
      }

      if (snap.targets.length < POINT_MAX_TARGETS) {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn";
        addBtn.dataset.pointAct = "add-more";
        addBtn.append(icon(Plus), document.createTextNode("再指一处"));
        addBtn.addEventListener("click", enterAddMore);
        chipsRow.append(addBtn);
      }

      const spacer = document.createElement("span");
      spacer.style.flex = "1";
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "btn ghost";
      closeBtn.setAttribute("aria-label", "关闭");
      closeBtn.append(icon(X));
      closeBtn.addEventListener("click", () => close(false));
      chipsRow.append(spacer, closeBtn);
      surfaceEl.append(chipsRow);
    }

    const hasFormTarget = snap.targets.some((t) => t.hasInputs);
    const placeholder = snap.targets.length >= 2
      ? (hasFormTarget ? "比如：按 1 填进 2，或对比两处…" : "比如：对比 1 和 2 的差别…")
      : snap.targets[0]?.kind === "region"
        ? "问圈出来的这一块…"
        : hasFormTarget
          ? "说一下怎么填这张表…"
          : "问问选中的这一块…";

    const form = document.createElement("form");
    form.className = "fu-capsule";
    const input = document.createElement("input");
    input.className = "fu-input";
    input.type = "text";
    input.placeholder = placeholder;
    input.value = hasFormTarget && snap.targets.length >= 2 && !question ? "按 1 填进 2" : "";

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "fu-send";
    submitBtn.textContent = hasFormTarget ? "替我填好" : "问一下";
    submitBtn.disabled = !input.value.trim();

    input.addEventListener("input", () => {
      submitBtn.disabled = !input.value.trim();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (input.value.trim()) void submit(input.value);
    });
    form.append(input, submitBtn);
    surfaceEl.append(form);

    renderFrames();
    placeSurface("strip");
    requestAnimationFrame(() => input.focus({ preventScroll: true }));
  };

  const renderSurface = () => {
    ensureHost();
    if (!surfaceEl) return;
    const prevRect = !surfaceEl.hidden ? surfaceEl.getBoundingClientRect() : null;

    if (uiPhase === "closed" || uiPhase === "aiming") {
      surfaceEl.hidden = true;
      renderFrames();

      return;
    }

    if (uiPhase === "compose") {
      renderComposeStrip();

      return;
    }

    renderFrames();

    if (uiPhase === "filled") {
      surfaceEl.className = "strip";
      surfaceEl.hidden = false;
      surfaceEl.replaceChildren();
      const bar = document.createElement("div");
      bar.className = "filled-bar";
      const msg = document.createElement("div");
      msg.className = "filled-msg";
      msg.append(icon(Check), document.createTextNode(undone ? "已撤回刚才填入的内容。" : reply));

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "6px";

      if (undoFill && !undone) {
        const undoBtn = document.createElement("button");
        undoBtn.type = "button";
        undoBtn.className = "btn";
        undoBtn.dataset.pointAct = "undo-fill";
        undoBtn.append(icon(RotateCcw), document.createTextNode("撤回填写"));
        undoBtn.addEventListener("click", () => {
          undoFill?.();
          undone = true;
          renderSurface();
        });
        actions.append(undoBtn);
      }

      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "btn ghost";
      doneBtn.setAttribute("aria-label", "关闭");
      doneBtn.append(icon(X));
      doneBtn.addEventListener("click", () => close(false));
      actions.append(doneBtn);

      bar.append(msg, actions);
      surfaceEl.append(bar);
      placeSurface("strip");

      return;
    }

    surfaceEl.className = "note";
    surfaceEl.hidden = false;
    surfaceEl.replaceChildren();

    const snap = machine.snapshot();
    const head = document.createElement("div");
    head.className = "note-head";
    const title = document.createElement("span");
    title.className = "note-title";
    title.textContent = snap.targets.length >= 2
      ? `连指批注 · ${snap.targets.map((t) => `[${t.index}]`).join(" ")}`
      : snap.targets[0]?.kind === "region"
        ? "看图回答 · 框选画面"
        : `页边批注 · ${snap.targets[0]?.label ?? "当前位置"}`;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn ghost";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.append(icon(X));
    closeBtn.addEventListener("click", () => close(false));
    head.append(title, closeBtn);
    surfaceEl.append(head);

    if (uiPhase === "loading") {
      const st = document.createElement("div");
      st.className = "status";
      const dot = document.createElement("span");
      dot.className = "dot";
      st.append(dot, document.createTextNode("正在看框选的内容…"));
      surfaceEl.append(st);
      placeSurface("note");
      shellAnim = runShellMorph(surfaceEl, prevRect, shellAnim);

      return;
    }

    if (uiPhase === "consent") {
      const box = document.createElement("div");
      box.style.display = "flex";
      box.style.flexDirection = "column";
      box.style.gap = "10px";
      const msg = document.createElement("div");
      msg.style.display = "flex";
      msg.style.gap = "8px";
      msg.append(icon(ShieldAlert), document.createTextNode(consentReason ?? ""));
      const acts = document.createElement("div");
      acts.style.display = "flex";
      acts.style.justifyContent = "flex-end";
      acts.style.gap = "6px";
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
      acts.append(cancel, allow);
      box.append(msg, acts);
      surfaceEl.append(box);
      placeSurface("note");

      return;
    }

    if (uiPhase === "error") {
      const err = document.createElement("div");
      err.className = "reply err";
      err.textContent = reply;
      surfaceEl.append(err);
    } else {
      const { leadText, detailText } = splitLeadAndBody(lead, reply);

      if (leadText) {
        const leadEl = document.createElement("div");
        leadEl.className = "lead";
        const mark = document.createElement("mark");
        mark.textContent = leadText;
        leadEl.append(mark);
        surfaceEl.append(leadEl);
      }

      if (detailText) {
        const bodyEl = document.createElement("div");
        bodyEl.className = "reply";
        bodyEl.textContent = detailText;
        surfaceEl.append(bodyEl);
      }
    }

    const meta = document.createElement("div");
    meta.className = "note-meta";
    const leftActs = document.createElement("div");
    leftActs.style.display = "flex";
    leftActs.style.gap = "2px";
    leftActs.style.marginLeft = "-6px";

    if (snap.targets.length < POINT_MAX_TARGETS) {
      const addMore = document.createElement("button");
      addMore.type = "button";
      addMore.className = "btn ghost";
      addMore.append(icon(Plus), document.createTextNode("再指一处"));
      addMore.addEventListener("click", enterAddMore);
      leftActs.append(addMore);
    }

    const openPanel = document.createElement("button");
    openPanel.type = "button";
    openPanel.className = "btn ghost";
    openPanel.append(icon(PanelRight), document.createTextNode("侧栏继续"));
    openPanel.addEventListener("click", () => {
      void chrome.runtime.sendMessage({ type: "cursor_ask_open_panel" }).catch(() => {});
      close(false);
    });

    meta.append(leftActs, openPanel);
    surfaceEl.append(meta);

    const followForm = document.createElement("form");
    followForm.className = "fu-capsule";
    const followIn = document.createElement("input");
    followIn.className = "fu-input";
    followIn.type = "text";
    followIn.placeholder = "继续追问…";
    const sendBtn = document.createElement("button");
    sendBtn.type = "submit";
    sendBtn.className = "fu-send icon-only";
    sendBtn.setAttribute("aria-label", "发送");
    sendBtn.disabled = true;
    sendBtn.append(icon(ArrowUp));
    followIn.addEventListener("input", () => {
      sendBtn.disabled = !followIn.value.trim();
    });
    followForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (followIn.value.trim()) void submit(followIn.value);
    });
    followForm.append(followIn, sendBtn);
    surfaceEl.append(followForm);
    placeSurface("note");
    shellAnim = runShellMorph(surfaceEl, prevRect, shellAnim);
  };

  function bindCatcherEvents(el: HTMLDivElement): void {
    el.addEventListener("pointermove", (e) => {
      if (uiPhase !== "aiming") return;
      e.preventDefault();
      const snap = machine.snapshot();

      if (snap.dragging || e.buttons === 1) {
        machine.pointerMove(e.clientX, e.clientY);
        renderFrames();
      } else {
        updateAimAt(e.clientX, e.clientY);
      }
    });

    el.addEventListener("wheel", (e) => {
      if (uiPhase !== "aiming") return;
      const snap = machine.snapshot();
      if (snap.stack.length <= 1) return;
      e.preventDefault();
      e.stopPropagation();
      machine.wheel(e.deltaY);
      renderFrames();
    }, { passive: false });

    el.addEventListener("pointerdown", (e) => {
      if (uiPhase !== "aiming" || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      if (domStack.length === 0) updateAimAt(e.clientX, e.clientY);
      machine.pointerDown(e.clientX, e.clientY);
      renderFrames();
    });

    el.addEventListener("pointerup", (e) => {
      if (uiPhase !== "aiming" || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);

      const beforeLevel = machine.snapshot().level;
      const chosenEntry = domStack[beforeLevel] ?? null;
      const prevCount = machine.snapshot().targets.length;
      const after = machine.pointerUp(e.clientX, e.clientY, e.shiftKey);

      if (after.targets.length > prevCount) {
        const newest = after.targets.at(-1)!;
        if (newest.kind === "block" && chosenEntry) {
          lockedElements.set(newest.index, chosenEntry.element);
        }
      }

      if (after.phase === "aiming") {
        renderFrames();

        return;
      }

      if (after.phase === "ready") {
        const single = after.targets.length === 1 ? after.targets[0] : null;
        const singleEl = single ? lockedElements.get(single.index) : null;

        if (
          single
          && single.kind === "block"
          && singleEl
          && !single.isGraphic
          && !single.hasInputs
          && single.text.trim().length > 0
          && hooks?.onSingleBlockPointed
        ) {
          const accepted = hooks.onSingleBlockPointed(singleEl, single.text);

          if (accepted) {
            machine.reset();
            lockedElements.clear();
            uiPhase = "closed";
            externalBookedEl = singleEl;
            if (surfaceEl) surfaceEl.hidden = true;
            renderFrames();

            return;
          }
        }

        question = "";
        uiPhase = "compose";
        renderSurface();
      }
    });

    el.addEventListener("contextmenu", (e) => {
      if (uiPhase === "aiming") {
        e.preventDefault();
        close(false);
      }
    });
  }

  const openAt = (x?: number, y?: number) => {
    clearExternalHighlight();
    ensureHost();
    lockedElements.clear();
    machine.enter();
    question = "";
    lead = "";
    reply = "";
    consentReason = null;
    undoFill = null;
    undone = false;
    uiPhase = "aiming";
    if (surfaceEl) surfaceEl.hidden = true;
    if (connectorSvg) connectorSvg.style.display = "none";
    const px = typeof x === "number" ? x : lastPointer.x;
    const py = typeof y === "number" ? y : lastPointer.y;
    updateAimAt(px, py);
  };

  const resumeMultiFrom = (firstElement: HTMLElement) => {
    clearExternalHighlight();
    ensureHost();
    lockedElements.clear();
    const candidate: AimCandidate = describeBlock(firstElement);
    machine.seedFirstTarget(candidate);
    lockedElements.set(1, firstElement);
    question = "";
    lead = "";
    reply = "";
    uiPhase = "aiming";
    if (surfaceEl) surfaceEl.hidden = true;
    if (connectorSvg) connectorSvg.style.display = "none";
    renderFrames();
  };

  addEventListener("pointermove", (e) => {
    if (!e.isTrusted || uiPhase !== "closed") return;
    lastPointer = { x: Math.round(e.clientX), y: Math.round(e.clientY) };
  }, { passive: true });

  addEventListener("scroll", () => {
    if (uiPhase !== "closed" || externalBookedEl) {
      renderFrames();
      if (uiPhase === "compose" || uiPhase === "filled") placeSurface("strip");
      else if (uiPhase !== "closed" && uiPhase !== "aiming") placeSurface("note");
    }
  }, { capture: true, passive: true });

  addEventListener("resize", () => {
    if (uiPhase !== "closed" || externalBookedEl) renderFrames();
  }, { passive: true });

  addEventListener("keydown", (e) => {
    if (!e.isTrusted) return;

    if (e.key === "Escape" && uiPhase !== "closed") {
      e.preventDefault();
      e.stopPropagation();
      const next = machine.cancel();

      if (next.phase === "ready") {
        uiPhase = "compose";
        renderSurface();
      } else {
        close(false);
      }

      return;
    }

    if (isEditableTarget(e.target)) return;

    if (matchesPointShortcut(e, shortcut, navigator.platform)) {
      const hasSel = Boolean(getSelection()?.toString().trim());

      if (hasSel && hooks?.onSelectionShortcut?.()) {
        e.preventDefault();
        e.stopPropagation();

        return;
      }

      e.preventDefault();
      e.stopPropagation();

      if (uiPhase === "aiming") close(false);
      else openAt();
    }
  }, true);

  addEventListener("pointerdown", (e) => {
    if (uiPhase === "closed" || uiPhase === "aiming" || !host) return;
    if (!e.composedPath().includes(host)) close(false);
  }, true);

  chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse) => {
    if (!raw || typeof raw !== "object") return;
    const msg = raw as Record<string, unknown>;

    if (msg.type === "point-enter") {
      openAt();
      sendResponse({ ok: true });
    }
  });

  const ns = (window.__sideagent ??= {});
  ns.openCursorAsk = (x?: number, y?: number) => openAt(x, y);
  ns.submitCursorAsk = (q: string, allowSensitive?: boolean) => submit(q, allowSensitive === true);
  ns.cursorAskState = () => {
    const r = uiPhase !== "closed" && surfaceEl && !surfaceEl.hidden ? surfaceEl.getBoundingClientRect() : null;

    return {
      open: uiPhase !== "closed",
      phase: uiPhase === "closed" ? null : uiPhase,
      hover: lastHover,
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

  return { openAt, close, resumeMultiFrom, clearExternalHighlight };
}
