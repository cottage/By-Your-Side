export interface CursorHoverInfo {
  x: number;
  y: number;
  tag: string;
  text: string;
  label?: string;
}

export interface CursorFormField {
  fieldId: string;
  label: string;
  kind: "text" | "select" | "checkbox";
  currentValue: string;
  options?: string[];
}

export interface CursorPointTarget {
  index: number;
  kind: "block" | "region";
  label: string;
  text: string;
  fields?: CursorFormField[];
}

export interface CursorFieldFill {
  fieldId: string;
  value: string;
}

export interface CursorAskRequest {
  type: "cursor_ask_request";
  requestId: string;
  conversationId?: string;
  question: string;
  url: string;
  title: string;
  hover: CursorHoverInfo;
  snapshot: string;
  targets?: CursorPointTarget[];
  imageBase64?: string;
  imageMimeType?: "image/jpeg" | "image/png";
}

export type CursorAskClientMessage = CursorAskRequest;

export interface CursorAskResult {
  type: "cursor_ask_result";
  requestId: string;
  ok: boolean;
  action?: "answer" | "fill" | "task";
  lead?: string;
  reply: string;
  ref?: string | null;
  label?: string | null;
  fills?: CursorFieldFill[];
  taskSummary?: string;
  error?: string;
}

export interface CursorPrivacyDecision {
  blocked: boolean;
  reason?: string;
  code?: "password_input" | "secret_text" | "sensitive_host" | "sensitive_path";
}

const DOC_ALLOW_HOSTS = /^(?:docs\.|developer\.|learn\.|api-docs\.|man7\.org|mdn\.|nextjs\.org|react\.dev|typescriptlang\.org|github\.com\/[^/]+\/[^/]+\/(?:blob|tree|pull|issues|wiki))/i;

const HARD_SENSITIVE_HOSTS = /(?:bank|icbc|cmbchina|chase|paypal|alipay|stripe\.com\/dashboard|dashboard\.stripe\.com|console\.aws|console\.cloud\.google|portal\.azure|console\.aliyun|vault\.|1password|bitwarden)/i;

const OFFICE_SENSITIVE_HOSTS = /(?:mail\.google|outlook\.live|mail\.qq|feishu\.cn|larksuite\.com|slack\.com|dingtalk\.com|notion\.so|docs\.google\.com)/i;

const HARD_SENSITIVE_PATHS = /\/(?:login|signin|checkout|payment|transfer|wallet|billing|iam\/keys|api-?keys?|secrets?)\b/i;

const OFFICE_SENSITIVE_PATHS = /\/(?:inbox|messages?|direct)\b/i;

const SECRET_TEXT_RE = /\b(?:sk-[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|6222[\d*\s]{10,})\b/;

const VISUAL_CUE_RE = /(颜色|柱子|柱状|折线|图表|饼图|图标|齿轮|按钮在哪|长什么样|红|绿|蓝|黄|紫|左上|右上|左下|右下|画面|截图|图片|样式|排版|峰值|拐点|走势)/;

const GRAPHIC_TAGS = new Set(["canvas", "svg", "img", "video"]);

export function evaluateCursorPrivacy(input: {
  url: string;
  hasPasswordInput: boolean;
  visibleTextSample: string;
  scopedByUser?: boolean;
}): CursorPrivacyDecision {
  if (input.hasPasswordInput) {
    return { blocked: true, code: "password_input", reason: "所选范围含密码输入框，默认不外发文字和截图。" };
  }

  if (SECRET_TEXT_RE.test(input.visibleTextSample)) {
    return { blocked: true, code: "secret_text", reason: "所选内容含密钥或卡号，默认不外发文字和截图。" };
  }

  // WHY: 必须先于公开文档域名白名单检查高敏与办公主机，避免 docs.google.com 被 ^docs\. 误放行。
  if (HARD_SENSITIVE_HOSTS.test(input.url)) {
    return { blocked: true, code: "sensitive_host", reason: "网银、支付或密钥站点默认不外发页面文字和截图。" };
  }

  if (!input.scopedByUser && OFFICE_SENSITIVE_HOSTS.test(input.url)) {
    return { blocked: true, code: "sensitive_host", reason: "敏感站点默认不外发页面文字和截图。" };
  }

  const stripped = input.url.replace(/^https?:\/\//i, "");
  const isDocHost = DOC_ALLOW_HOSTS.test(stripped);

  if (!isDocHost) {
    try {
      const path = new URL(input.url).pathname;

      if (HARD_SENSITIVE_PATHS.test(path)) {
        return { blocked: true, code: "sensitive_path", reason: "当前登录或账单页默认不外发页面文字和截图。" };
      }

      if (!input.scopedByUser && OFFICE_SENSITIVE_PATHS.test(path)) {
        return { blocked: true, code: "sensitive_path", reason: "当前私信或收件页默认不外发整页内容。" };
      }
    } catch {
      return { blocked: true, code: "sensitive_path", reason: "页面地址无效，默认不外发页面文字和截图。" };
    }
  }

  return { blocked: false };
}

export function needsCursorScreenshot(input: {
  question: string;
  hover: CursorHoverInfo;
  hasRegionTarget?: boolean;
}): boolean {
  if (input.hasRegionTarget) return true;
  if (VISUAL_CUE_RE.test(input.question)) return true;

  const tag = input.hover.tag.toLowerCase();

  if (GRAPHIC_TAGS.has(tag)) return true;

  if ((tag === "button" || tag === "a") && !input.hover.text.trim()) return true;

  return false;
}

export function normalizeCursorRef(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) return String(raw);

  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^@/, "").replace(/^\[?ref=/i, "").replace(/\]$/, "").trim();

  return /^\d+$/.test(cleaned) ? cleaned : null;
}

export function sanitizeCursorFills(raw: unknown, allowedFieldIds: ReadonlySet<string>): CursorFieldFill[] {
  if (!Array.isArray(raw) || allowedFieldIds.size === 0) return [];
  const out: CursorFieldFill[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const fieldId = typeof rec.fieldId === "string" ? rec.fieldId.trim() : "";
    const value = typeof rec.value === "string" ? rec.value.slice(0, 1000) : typeof rec.value === "number" || typeof rec.value === "boolean" ? String(rec.value) : null;

    if (!fieldId || value === null || seen.has(fieldId) || !allowedFieldIds.has(fieldId)) continue;
    seen.add(fieldId);
    out.push({ fieldId, value });
  }

  return out;
}

export function sanitizeCursorAnswer(input: {
  reply: string;
  ref?: unknown;
  label?: unknown;
  validRefs: ReadonlySet<string>;
}): { reply: string; ref: string | null; label: string | null } {
  const norm = normalizeCursorRef(input.ref);
  const valid = norm !== null && input.validRefs.has(norm);
  const rawLabel = typeof input.label === "string" ? input.label.trim().slice(0, 16) : "";
  const reply = input.reply.trim();

  if (valid) {
    return { reply, ref: norm, label: rawLabel || null };
  }

  const cleaned = reply
    .replace(/[，,；;。]?\s*(?:已|已经|帮你)?(?:在页面上)?(?:圈出|标出|圈出来了|高亮了)[^。！？!?]*([。！？!?])?/g, (_, end: string | undefined) => end ?? "")
    .trim();

  return { reply: cleaned || reply, ref: null, label: null };
}

function isValidTargetList(raw: unknown): raw is CursorPointTarget[] {
  if (!Array.isArray(raw) || raw.length > 3) return false;

  for (const item of raw) {
    if (!item || typeof item !== "object") return false;
    const t = item as Record<string, unknown>;
    if (typeof t.index !== "number" || (t.kind !== "block" && t.kind !== "region")) return false;
    if (typeof t.label !== "string" || t.label.length > 160) return false;
    if (typeof t.text !== "string" || t.text.length > 8000) return false;
  }

  return true;
}

export function isCursorAskClientMessage(raw: unknown): raw is CursorAskClientMessage {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const m = raw as Record<string, unknown>;

  if (m.type !== "cursor_ask_request") return false;
  if (typeof m.requestId !== "string" || !m.requestId || m.requestId.length > 120) return false;
  if (typeof m.question !== "string" || !m.question.trim() || m.question.length > 2000) return false;
  if (typeof m.url !== "string" || m.url.length > 4096) return false;
  if (typeof m.title !== "string" || m.title.length > 500) return false;
  if (typeof m.snapshot !== "string" || m.snapshot.length > 16000) return false;
  if (m.targets !== undefined && !isValidTargetList(m.targets)) return false;
  if (!m.hover || typeof m.hover !== "object" || Array.isArray(m.hover)) return false;
  const h = m.hover as Record<string, unknown>;

  if (typeof h.x !== "number" || typeof h.y !== "number" || typeof h.tag !== "string" || typeof h.text !== "string") return false;
  if (h.tag.length > 40 || h.text.length > 300) return false;
  if (h.label !== undefined && (typeof h.label !== "string" || h.label.length > 120)) return false;
  if (m.imageBase64 !== undefined && (typeof m.imageBase64 !== "string" || m.imageBase64.length > 3_500_000)) return false;
  if (m.imageMimeType !== undefined && m.imageMimeType !== "image/jpeg" && m.imageMimeType !== "image/png") return false;

  return true;
}

export function isCursorAskResult(raw: unknown): raw is CursorAskResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const m = raw as Record<string, unknown>;

  if (m.type !== "cursor_ask_result") return false;
  if (typeof m.requestId !== "string" || !m.requestId || m.requestId.length > 120) return false;
  if (typeof m.ok !== "boolean") return false;
  if (typeof m.reply !== "string" || m.reply.length > 2000) return false;
  if (m.action !== undefined && m.action !== "answer" && m.action !== "fill" && m.action !== "task") return false;
  if (m.lead !== undefined && (typeof m.lead !== "string" || m.lead.length > 400)) return false;
  if (m.ref !== undefined && m.ref !== null && (typeof m.ref !== "string" || m.ref.length > 40)) return false;
  if (m.label !== undefined && m.label !== null && (typeof m.label !== "string" || m.label.length > 40)) return false;
  if (m.fills !== undefined && !Array.isArray(m.fills)) return false;
  if (m.taskSummary !== undefined && (typeof m.taskSummary !== "string" || m.taskSummary.length > 400)) return false;
  if (m.error !== undefined && (typeof m.error !== "string" || m.error.length > 500)) return false;

  return true;
}
