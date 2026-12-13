import { controlOrMetaKey } from "./pointer-input.js";

export const POINT_SHORTCUT_KEY = "sideagent_point_shortcut";
export const POINT_DRAG_THRESHOLD_PX = 12;
export const POINT_MIN_REGION_PX = 16;
export const POINT_MAX_TARGETS = 3;

export interface PointShortcut {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  code: string;
}

export const DEFAULT_POINT_SHORTCUT: PointShortcut = {
  mod: true,
  alt: false,
  shift: false,
  code: "KeyJ",
};

export interface PointKeyEventLike {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
}

const MODIFIER_CODES = new Set([
  "MetaLeft",
  "MetaRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "CapsLock",
]);

const FUNCTION_KEY_RE = /^F(?:[1-9]|1[0-9])$/;

const CODE_LABELS: Record<string, string> = {
  Slash: "/",
  Backslash: "\\",
  Period: ".",
  Comma: ",",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Space: "空格",
};

function isFunctionCode(code: string): boolean {
  return FUNCTION_KEY_RE.test(code);
}

function isUsableCode(code: string): boolean {
  if (!code || MODIFIER_CODES.has(code)) return false;
  if (/^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code)) return true;
  if (isFunctionCode(code)) return true;

  return Object.prototype.hasOwnProperty.call(CODE_LABELS, code);
}

function codeGlyph(code: string): string {
  if (/^Key([A-Z])$/.test(code)) return code.slice(3);
  if (/^Digit([0-9])$/.test(code)) return code.slice(5);

  return CODE_LABELS[code] ?? code;
}

export function isMacPlatform(platform = ""): boolean {
  return controlOrMetaKey(platform) === "Meta";
}

export function parsePointShortcut(raw: unknown): PointShortcut {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_POINT_SHORTCUT };
  const candidate = raw as Record<string, unknown>;
  const code = typeof candidate.code === "string" ? candidate.code : "";
  const mod = candidate.mod === true;
  const alt = candidate.alt === true;
  const shift = candidate.shift === true;

  if (!isUsableCode(code)) return { ...DEFAULT_POINT_SHORTCUT };
  if (!mod && !alt && !isFunctionCode(code)) return { ...DEFAULT_POINT_SHORTCUT };

  return { mod, alt, shift, code };
}

export function isDefaultPointShortcut(shortcut: PointShortcut): boolean {
  return shortcut.mod === DEFAULT_POINT_SHORTCUT.mod
    && shortcut.alt === DEFAULT_POINT_SHORTCUT.alt
    && shortcut.shift === DEFAULT_POINT_SHORTCUT.shift
    && shortcut.code === DEFAULT_POINT_SHORTCUT.code;
}

export function recordPointShortcut(
  event: PointKeyEventLike,
  platform = "",
): { ok: true; shortcut: PointShortcut } | { ok: false; error: string } | null {
  if (MODIFIER_CODES.has(event.code)) return null;
  const mac = isMacPlatform(platform);
  const mod = mac ? event.metaKey : event.ctrlKey;
  const wrongPrimary = mac ? event.ctrlKey && !event.metaKey && !event.altKey : event.metaKey && !event.ctrlKey && !event.altKey;

  if (wrongPrimary) {
    return { ok: false, error: mac ? "Mac 上请搭配 ⌘ 或 ⌥ 按键。" : "请搭配 Ctrl 或 Alt 按键。" };
  }

  if (!isUsableCode(event.code)) {
    return { ok: false, error: "这个按键不支持设为指认快捷键，请换字母、数字、符号或 F1–F19。" };
  }

  if (!mod && !event.altKey && !isFunctionCode(event.code)) {
    return { ok: false, error: mac ? "请加上 ⌘ 或 ⌥ 组合键（或按 F1–F19），以免挡住平时打字。" : "请加上 Ctrl 或 Alt 组合键（或按 F1–F19），以免挡住平时打字。" };
  }

  return {
    ok: true,
    shortcut: { mod, alt: event.altKey, shift: event.shiftKey, code: event.code },
  };
}

export function matchesPointShortcut(
  event: PointKeyEventLike,
  shortcut: PointShortcut,
  platform = "",
): boolean {
  if (event.repeat || event.isComposing) return false;
  const mac = isMacPlatform(platform);
  const modPressed = mac ? event.metaKey : event.ctrlKey;
  const extraCtrlOrMeta = mac ? event.ctrlKey : event.metaKey;

  if (extraCtrlOrMeta) return false;

  return modPressed === shortcut.mod
    && event.altKey === shortcut.alt
    && event.shiftKey === shortcut.shift
    && event.code === shortcut.code;
}

export function formatPointShortcut(shortcut: PointShortcut, platform = ""): string {
  const mac = isMacPlatform(platform);
  const glyph = codeGlyph(shortcut.code);

  if (mac) {
    return `${shortcut.mod ? "⌘" : ""}${shortcut.alt ? "⌥" : ""}${shortcut.shift ? "⇧" : ""}${glyph}`;
  }

  const parts: string[] = [];
  if (shortcut.mod) parts.push("Ctrl");
  if (shortcut.alt) parts.push("Alt");
  if (shortcut.shift) parts.push("Shift");
  parts.push(glyph);

  return parts.join("+");
}

export interface PointRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AimCandidate {
  id: string;
  label: string;
  text: string;
  rect: PointRect;
  isTable?: boolean;
  isGraphic?: boolean;
  hasInputs?: boolean;
}

export interface LockedPointTarget {
  index: number;
  kind: "block" | "region";
  candidateId?: string;
  label: string;
  text: string;
  rect: PointRect;
  isTable?: boolean;
  isGraphic?: boolean;
  hasInputs?: boolean;
}

export type PointPhase = "idle" | "aiming" | "ready";

export interface PointMachineSnapshot {
  phase: PointPhase;
  stack: AimCandidate[];
  level: number;
  aimed: AimCandidate | null;
  dragging: boolean;
  dragRect: PointRect | null;
  targets: LockedPointTarget[];
}

function boxBetween(a: { x: number; y: number }, b: { x: number; y: number }): PointRect {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(Math.abs(b.x - a.x)),
    height: Math.round(Math.abs(b.y - a.y)),
  };
}

export class PointSessionMachine {
  private phase: PointPhase = "idle";
  private stack: AimCandidate[] = [];
  private level = 0;
  private dragStart: { x: number; y: number } | null = null;
  private dragCurrent: { x: number; y: number } | null = null;
  private dragging = false;
  private targets: LockedPointTarget[] = [];

  enter(): PointMachineSnapshot {
    this.phase = "aiming";
    this.stack = [];
    this.level = 0;
    this.clearDrag();
    this.targets = [];

    return this.snapshot();
  }

  startAddTarget(): PointMachineSnapshot {
    if (this.phase !== "ready" || this.targets.length === 0 || this.targets.length >= POINT_MAX_TARGETS) {
      return this.snapshot();
    }

    this.phase = "aiming";
    this.stack = [];
    this.level = 0;
    this.clearDrag();

    return this.snapshot();
  }

  seedFirstTarget(candidate: AimCandidate): PointMachineSnapshot {
    this.targets = [{
      index: 1,
      kind: "block",
      candidateId: candidate.id,
      label: candidate.label,
      text: candidate.text,
      rect: { ...candidate.rect },
      ...(candidate.isTable ? { isTable: true } : {}),
      ...(candidate.isGraphic ? { isGraphic: true } : {}),
      ...(candidate.hasInputs ? { hasInputs: true } : {}),
    }];
    this.phase = "aiming";
    this.stack = [];
    this.level = 0;
    this.clearDrag();

    return this.snapshot();
  }

  hover(candidates: AimCandidate[]): PointMachineSnapshot {
    if (this.phase !== "aiming" || this.dragStart) return this.snapshot();
    const sameLeaf = this.stack.length > 0 && candidates.length > 0 && this.stack[0]!.id === candidates[0]!.id;
    this.stack = candidates.slice();
    this.level = sameLeaf ? Math.min(this.level, Math.max(0, this.stack.length - 1)) : 0;

    return this.snapshot();
  }

  wheel(deltaY: number): PointMachineSnapshot {
    if (this.phase !== "aiming" || this.dragStart || this.stack.length <= 1 || deltaY === 0) {
      return this.snapshot();
    }

    if (deltaY < 0) {
      this.level = Math.min(this.stack.length - 1, this.level + 1);
    } else {
      this.level = Math.max(0, this.level - 1);
    }

    return this.snapshot();
  }

  pointerDown(x: number, y: number): PointMachineSnapshot {
    if (this.phase !== "aiming") return this.snapshot();
    this.dragStart = { x, y };
    this.dragCurrent = { x, y };
    this.dragging = false;

    return this.snapshot();
  }

  pointerMove(x: number, y: number): PointMachineSnapshot {
    if (this.phase !== "aiming" || !this.dragStart) return this.snapshot();
    this.dragCurrent = { x, y };

    if (!this.dragging) {
      const dist = Math.hypot(x - this.dragStart.x, y - this.dragStart.y);
      if (dist >= POINT_DRAG_THRESHOLD_PX) this.dragging = true;
    }

    return this.snapshot();
  }

  pointerUp(x: number, y: number, shiftKey = false): PointMachineSnapshot {
    if (this.phase !== "aiming" || !this.dragStart) return this.snapshot();
    this.dragCurrent = { x, y };
    const wasDragging = this.dragging || Math.hypot(x - this.dragStart.x, y - this.dragStart.y) >= POINT_DRAG_THRESHOLD_PX;
    const rect = boxBetween(this.dragStart, this.dragCurrent);
    this.clearDrag();

    if (this.targets.length >= POINT_MAX_TARGETS) {
      this.phase = "ready";

      return this.snapshot();
    }

    if (wasDragging) {
      if (rect.width < POINT_MIN_REGION_PX || rect.height < POINT_MIN_REGION_PX) {
        return this.snapshot();
      }

      this.targets.push({
        index: this.targets.length + 1,
        kind: "region",
        label: "框选画面",
        text: "",
        rect,
        isGraphic: true,
      });
    } else {
      const aimed = this.stack[this.level];
      if (!aimed) return this.snapshot();
      const existing = this.targets.findIndex((t) => t.kind === "block" && t.candidateId === aimed.id);

      if (existing >= 0) {
        if (this.targets.length > 1) {
          this.targets.splice(existing, 1);
          this.reindex();
        }
      } else {
        this.targets.push({
          index: this.targets.length + 1,
          kind: "block",
          candidateId: aimed.id,
          label: aimed.label,
          text: aimed.text,
          rect: { ...aimed.rect },
          ...(aimed.isTable ? { isTable: true } : {}),
          ...(aimed.isGraphic ? { isGraphic: true } : {}),
          ...(aimed.hasInputs ? { hasInputs: true } : {}),
        });
      }
    }

    if (this.targets.length === 0) return this.snapshot();
    const stayAiming = shiftKey && this.targets.length < POINT_MAX_TARGETS;
    this.phase = stayAiming ? "aiming" : "ready";

    return this.snapshot();
  }

  cancel(): PointMachineSnapshot {
    if (this.phase === "aiming" && this.dragStart) {
      this.clearDrag();

      return this.snapshot();
    }

    if (this.phase === "aiming" && this.targets.length > 0) {
      this.phase = "ready";
      this.stack = [];
      this.level = 0;

      return this.snapshot();
    }

    return this.reset();
  }

  reset(): PointMachineSnapshot {
    this.phase = "idle";
    this.stack = [];
    this.level = 0;
    this.clearDrag();
    this.targets = [];

    return this.snapshot();
  }

  snapshot(): PointMachineSnapshot {
    const aimed = this.phase === "aiming" && !this.dragging ? (this.stack[this.level] ?? null) : null;
    const dragRect = this.phase === "aiming" && this.dragging && this.dragStart && this.dragCurrent
      ? boxBetween(this.dragStart, this.dragCurrent)
      : null;

    return {
      phase: this.phase,
      stack: this.stack.slice(),
      level: this.level,
      aimed,
      dragging: this.dragging,
      dragRect,
      targets: this.targets.map((t) => ({ ...t, rect: { ...t.rect } })),
    };
  }

  private clearDrag(): void {
    this.dragStart = null;
    this.dragCurrent = null;
    this.dragging = false;
  }

  private reindex(): void {
    this.targets.forEach((t, idx) => {
      t.index = idx + 1;
    });
  }
}
