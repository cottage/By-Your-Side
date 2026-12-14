import { decodeHtmlEntities, htmlToCleanText } from "./text-utils.js";
import type { SiteFetchContext, SiteFetchResult, SiteFetcher } from "./types.js";

interface WeChatArticleData {
  title?: string;
  author?: string;
  publishTime?: string;
  body: string;
  partial?: boolean;
}

const TRAILING_CUT_LINE = /^(?:喜欢此内容的人还喜欢|微信扫一扫|继续滑动看下一个|轻触阅读原文|向上滑动看下一个|长按识别(?:上方|下方)?二维码.*|长按(?:上方|下方)?二维码.*|扫码关注.*|扫描(?:下方)?二维码.*|点击(?:上方)?蓝字关注.*|往期(?:推荐|精选|回顾)[：:]?)$/;

const STANDALONE_CHROME_LINE = /^(?:预览时标签不可点|关注该公众号|使用小程序|使用完整服务|已无更多赞赏|赞赏|阅读原文|写留言|收录于合集.*|上一篇[：:\s].*|下一篇[：:\s].*|分享|收藏|在看|点赞|喜欢作者)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanSingleLine(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
}

function isWeChatArticleUrl(url: URL): boolean {
  if (url.hostname.toLowerCase() !== "mp.weixin.qq.com") return false;
  if (/^\/s\/[^/]+/.test(url.pathname)) return true;
  return url.pathname === "/s" && url.search.length > 1;
}

function findTagClose(html: string, start: number): number {
  let quote = "";
  for (let i = start; i < html.length; i++) {
    const ch = html[i]!;
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function extractElementInnerHtmlById(html: string, id: string): string | null {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const openRe = new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)\\b[^>]*\\bid=(?:"${escaped}"|'${escaped}')[^>]*>`, "i");
  const match = openRe.exec(html);
  if (!match || match.index === undefined) return null;

  const tagName = match[1]!.toLowerCase();
  const contentStart = match.index + match[0].length;
  if (match[0].endsWith("/>")) return "";

  const tagRe = new RegExp(`<!--|[<]\\/?${tagName}\\b`, "gi");
  tagRe.lastIndex = contentStart;
  let depth = 1;
  let token = tagRe.exec(html);

  while (token) {
    if (token[0] === "<!--") {
      const commentEnd = html.indexOf("-->", token.index + 4);
      if (commentEnd === -1) break;
      tagRe.lastIndex = commentEnd + 3;
    } else if (token[0].startsWith("</")) {
      depth -= 1;
      if (depth === 0) return html.slice(contentStart, token.index);
      const closePos = findTagClose(html, token.index + token[0].length);
      if (closePos === -1) break;
      tagRe.lastIndex = closePos + 1;
    } else {
      const closePos = findTagClose(html, token.index + token[0].length);
      if (closePos === -1) break;
      if (html[closePos - 1] !== "/") depth += 1;
      tagRe.lastIndex = closePos + 1;
    }
    token = tagRe.exec(html);
  }
  return null;
}

export function stripWeChatFooters(text: string): string {
  const rawLines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (trimmed && TRAILING_CUT_LINE.test(trimmed) && kept.some(l => l.trim().length > 0)) {
      break;
    }
    kept.push(line);
  }

  while (kept.length > 0) {
    const last = kept[kept.length - 1]!.trim();
    if (!last || STANDALONE_CHROME_LINE.test(last)) {
      kept.pop();
    } else {
      break;
    }
  }

  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function extractMetaContent(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta\\b[^>]*\\b(?:property|name)=["']${escaped}["'][^>]*\\bcontent=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta\\b[^>]*\\bcontent=["']([^"']*)["'][^>]*\\b(?:property|name)=["']${escaped}["'][^>]*>`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1]) return cleanSingleLine(decodeHtmlEntities(match[1]));
  }
  return "";
}

function extractJsVar(html: string, varName: string): string {
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`\\bvar\\s+${escaped}\\s*=\\s*(?:htmlDecode\\()?["']([^"'\\n]{1,300})["']`, "i").exec(html);
  return match?.[1] ? cleanSingleLine(decodeHtmlEntities(match[1])) : "";
}

function parseFromProbe(probed: unknown): WeChatArticleData | null {
  if (!isRecord(probed)) return null;
  const contentHtml = typeof probed.contentHtml === "string" ? probed.contentHtml : "";
  if (!contentHtml.trim()) return null;
  const body = stripWeChatFooters(htmlToCleanText(contentHtml));
  if (!body) return null;
  return {
    title: cleanSingleLine(probed.title) || undefined,
    author: cleanSingleLine(probed.author) || undefined,
    publishTime: cleanSingleLine(probed.publishTime) || undefined,
    body,
    partial: probed.truncated === true,
  };
}

function stripNoiseHtmlBlocks(html: string): string {
  let out = html;
  const openRe = /<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*(?:\bclass=["'][^"']*\b(?:qr_code_pc|reward_area|reward_qrcode_area|rich_media_tool|js_related_articles|related_article|wx_follow_context)\b[^"']*["']|\bid=["'](?:js_pc_qr_code|js_reward_area|js_toobar3|js_tags)["'])[^>]*>/i;
  for (let pass = 0; pass < 16; pass++) {
    const match = openRe.exec(out);
    if (!match || match.index === undefined) break;
    const tagName = match[1]!.toLowerCase();
    const contentStart = match.index + match[0].length;
    if (match[0].endsWith("/>")) {
      out = `${out.slice(0, match.index)} ${out.slice(contentStart)}`;
      continue;
    }
    const tagRe = new RegExp(`<!--|[<]\\/?${tagName}\\b`, "gi");
    tagRe.lastIndex = contentStart;
    let depth = 1;
    let endIdx = -1;
    let token = tagRe.exec(out);
    while (token) {
      if (token[0] === "<!--") {
        const commentEnd = out.indexOf("-->", token.index + 4);
        if (commentEnd === -1) break;
        tagRe.lastIndex = commentEnd + 3;
      } else if (token[0].startsWith("</")) {
        const closePos = findTagClose(out, token.index + token[0].length);
        if (closePos === -1) break;
        depth -= 1;
        if (depth === 0) { endIdx = closePos + 1; break; }
        tagRe.lastIndex = closePos + 1;
      } else {
        const closePos = findTagClose(out, token.index + token[0].length);
        if (closePos === -1) break;
        if (out[closePos - 1] !== "/") depth += 1;
        tagRe.lastIndex = closePos + 1;
      }
      token = tagRe.exec(out);
    }
    if (endIdx === -1) break;
    out = `${out.slice(0, match.index)} ${out.slice(endIdx)}`;
  }
  return out;
}

function parseFromHtml(html: string, truncated: boolean): WeChatArticleData | null {
  const contentHtml = extractElementInnerHtmlById(html, "js_content");
  if (!contentHtml) return null;

  const body = stripWeChatFooters(htmlToCleanText(stripNoiseHtmlBlocks(contentHtml)));
  if (!body) return null;

  const titleInner = extractElementInnerHtmlById(html, "activity-name");
  const title =
    (titleInner ? cleanSingleLine(htmlToCleanText(titleInner)) : "") ||
    extractMetaContent(html, "og:title") ||
    extractJsVar(html, "msg_title") ||
    undefined;

  const authorInner = extractElementInnerHtmlById(html, "js_name");
  const author =
    (authorInner ? cleanSingleLine(htmlToCleanText(authorInner)) : "") ||
    extractMetaContent(html, "author") ||
    extractJsVar(html, "nickname") ||
    undefined;

  const timeInner = extractElementInnerHtmlById(html, "publish_time");
  const publishTime =
    (timeInner ? cleanSingleLine(htmlToCleanText(timeInner)) : "") ||
    extractJsVar(html, "publish_time") ||
    undefined;

  return { title, author, publishTime, body, partial: truncated };
}

function formatWeChatArticle(data: WeChatArticleData, fallbackTitle: string): SiteFetchResult {
  const sections: string[] = [];
  const heading = data.title || cleanSingleLine(fallbackTitle);
  if (heading) sections.push(`# ${heading}`);

  const meta: string[] = [];
  if (data.author) meta.push(`Account: ${data.author}`);
  if (data.publishTime) meta.push(`Published: ${data.publishTime}`);
  if (meta.length) sections.push(meta.join(" | "));

  sections.push(data.body);
  return {
    text: sections.join("\n\n"),
    title: data.title || fallbackTitle,
    fetcherId: "wechat",
    ...(data.partial ? { partial: true } : {}),
  };
}

export const wechatFetcher: SiteFetcher = {
  id: "wechat",
  match(url: URL): boolean {
    return isWeChatArticleUrl(url);
  },
  async fetch(ctx: SiteFetchContext): Promise<SiteFetchResult | null> {
    if (!isWeChatArticleUrl(ctx.url)) return null;

    const probed = await ctx.readPageProbe<unknown>({ kind: "wechat-article" });
    const fromProbe = parseFromProbe(probed);
    if (fromProbe) return formatWeChatArticle(fromProbe, ctx.title);

    const res = await ctx.fetchSameSession({ url: ctx.url.href, method: "GET" });
    if (!res?.ok || !res.text.trim()) return null;

    const fromHtml = parseFromHtml(res.text, Boolean(res.truncated));
    if (!fromHtml) return null;
    return formatWeChatArticle(fromHtml, ctx.title);
  },
};
