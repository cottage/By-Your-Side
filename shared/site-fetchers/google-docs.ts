import { csvToMarkdownTableWithMeta, decodeHtmlEntities, htmlToCleanText } from "./text-utils.js";
import type { SiteFetchContext, SiteFetchResponse, SiteFetchResult, SiteFetcher } from "./types.js";

type GoogleDocKind = "document" | "spreadsheets" | "presentation";

interface ParsedGoogleDoc {
  kind: GoogleDocKind;
  id: string;
  userPrefix: string;
}

const GOOGLE_DOC_PATH = /^(\/u\/\d+)?\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]+)(?:\/|$)/;

function parseGoogleDocUrl(url: URL): ParsedGoogleDoc | null {
  if (url.hostname.toLowerCase() !== "docs.google.com") return null;
  const match = GOOGLE_DOC_PATH.exec(url.pathname);
  if (!match) return null;
  return {
    userPrefix: match[1] ?? "",
    kind: match[2] as GoogleDocKind,
    id: match[3]!,
  };
}

function extractSheetGid(url: URL): string | null {
  const fromHash = /(?:^|[#&])gid=(\d+)/.exec(url.hash)?.[1];
  if (fromHash) return fromHash;
  const fromQuery = url.searchParams.get("gid");
  return fromQuery && /^\d+$/.test(fromQuery) ? fromQuery : null;
}

function isGoogleAuthResponse(res: SiteFetchResponse): boolean {
  try {
    const finalUrl = new URL(res.url);
    const host = finalUrl.hostname.toLowerCase();
    if (host === "accounts.google.com" || host.endsWith(".accounts.google.com")) return true;
    if (/^\/(?:ServiceLogin|v3\/signin|AccountChooser)/i.test(finalUrl.pathname)) return true;
  } catch {
  }
  const head = res.text.slice(0, 4_000);
  if (/<title[^>]*>[^<]*(?:Sign in|Google Accounts|登录)[^<]*<\/title>/i.test(head)) return true;
  if (/accounts\.google\.com\/(?:ServiceLogin|v3\/signin)/i.test(head) && /<(?:form|meta|script)/i.test(head)) return true;
  if (/id=["']gaia_loginform["']|name=["']identifier["'][^>]*accounts\.google\.com/i.test(head)) return true;
  return false;
}

function looksLikeHtml(res: SiteFetchResponse): boolean {
  if (/text\/html|application\/xhtml/i.test(res.contentType)) return true;
  return /^\s*<(?:!doctype\s+html|html\b)/i.test(res.text);
}

function extractDocTitle(html: string): string | undefined {
  const raw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  if (!raw) return undefined;
  const cleaned = decodeHtmlEntities(raw)
    .replace(/\s*-\s*Google\s+(?:Docs|Sheets|Slides)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}

const GOOGLE_EXPORT_HOSTS = [".googleusercontent.com"] as const;

async function fetchDocument(ctx: SiteFetchContext, base: string): Promise<SiteFetchResult | null> {
  const mobile = await ctx.fetchSameSession({ url: `${base}/mobilebasic`, method: "GET" });
  if (mobile?.ok && !isGoogleAuthResponse(mobile)) {
    const text = htmlToCleanText(mobile.text);
    if (text) {
      return {
        text,
        title: extractDocTitle(mobile.text) ?? ctx.title,
        fetcherId: "google-docs",
        ...(mobile.truncated ? { partial: true } : {}),
      };
    }
  }

  const plain = await ctx.fetchSameSession({ url: `${base}/export?format=txt`, method: "GET", allowHosts: GOOGLE_EXPORT_HOSTS });
  if (plain?.ok && !isGoogleAuthResponse(plain) && !looksLikeHtml(plain)) {
    const text = plain.text.replace(/^\uFEFF/, "").trim();
    if (text) return { text, title: ctx.title, fetcherId: "google-docs", ...(plain.truncated ? { partial: true } : {}) };
  }
  return null;
}

async function fetchSpreadsheet(ctx: SiteFetchContext, base: string): Promise<SiteFetchResult | null> {
  const gid = extractSheetGid(ctx.url);
  const csvUrl = `${base}/export?format=csv${gid ? `&gid=${encodeURIComponent(gid)}` : ""}`;
  const csv = await ctx.fetchSameSession({ url: csvUrl, method: "GET", allowHosts: GOOGLE_EXPORT_HOSTS });
  if (csv?.ok && !isGoogleAuthResponse(csv) && !looksLikeHtml(csv)) {
    const table = csvToMarkdownTableWithMeta(csv.text);
    if (table.text) {
      return {
        text: table.text,
        title: ctx.title,
        fetcherId: "google-docs",
        ...(csv.truncated || table.truncated ? { partial: true } : {}),
      };
    }
  }

  const htmlView = await ctx.fetchSameSession({ url: `${base}/htmlview`, method: "GET" });
  if (htmlView?.ok && !isGoogleAuthResponse(htmlView)) {
    const text = htmlToCleanText(htmlView.text);
    if (text) {
      return {
        text,
        title: extractDocTitle(htmlView.text) ?? ctx.title,
        fetcherId: "google-docs",
        ...(htmlView.truncated ? { partial: true } : {}),
      };
    }
  }
  return null;
}

async function fetchPresentation(ctx: SiteFetchContext, base: string): Promise<SiteFetchResult | null> {
  const htmlPresent = await ctx.fetchSameSession({ url: `${base}/htmlpresent`, method: "GET" });
  if (htmlPresent?.ok && !isGoogleAuthResponse(htmlPresent)) {
    const text = htmlToCleanText(htmlPresent.text);
    if (text) {
      return {
        text,
        title: extractDocTitle(htmlPresent.text) ?? ctx.title,
        fetcherId: "google-docs",
        ...(htmlPresent.truncated ? { partial: true } : {}),
      };
    }
  }

  const plain = await ctx.fetchSameSession({ url: `${base}/export/txt`, method: "GET", allowHosts: GOOGLE_EXPORT_HOSTS });
  if (plain?.ok && !isGoogleAuthResponse(plain) && !looksLikeHtml(plain)) {
    const text = plain.text.replace(/^\uFEFF/, "").trim();
    if (text) return { text, title: ctx.title, fetcherId: "google-docs", ...(plain.truncated ? { partial: true } : {}) };
  }
  return null;
}

export const googleDocsFetcher: SiteFetcher = {
  id: "google-docs",
  match(url: URL): boolean {
    return parseGoogleDocUrl(url) !== null;
  },
  async fetch(ctx: SiteFetchContext): Promise<SiteFetchResult | null> {
    const parsed = parseGoogleDocUrl(ctx.url);
    if (!parsed) return null;
    const base = `${ctx.url.origin}${parsed.userPrefix}/${parsed.kind}/d/${parsed.id}`;
    if (parsed.kind === "document") return fetchDocument(ctx, base);
    if (parsed.kind === "spreadsheets") return fetchSpreadsheet(ctx, base);
    return fetchPresentation(ctx, base);
  },
};
