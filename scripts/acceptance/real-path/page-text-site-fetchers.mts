import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createChecks, REPO, launchRealPath, requireHeadless, siteAddress, until, type Json } from "./harness.mts";
import { startScriptedModel, type Rule } from "./scripted-model.mts";

requireHeadless();

const out = process.env.OUT_DIR ?? join(REPO, "out/acceptance/real-path", `${new Date().toISOString().replace(/[:.]/g, "-")}-page-text-site-fetchers`);
await mkdir(out, { recursive: true });

const NEXT_ERROR_MSG = "TypeError: Cannot read properties of undefined (reading 'renderMetrics') [code 987654]";
const NEXT_STACK_LINE = "at DashboardPage (app/dashboard/page.tsx:42:17)";
const NEXT_BASE_TEXT = "仪表盘基础壳层已挂载，等待数据渲染。";

const VITE_ERROR_MSG = "Transform failed with 1 error: Unexpected token near export";
const VITE_STACK_LINE = "at failureErrorWithLog (node_modules/esbuild/lib/main.js:1472:15)";
const VITE_BASE_TEXT = "Vite 本地开发页面基础区域。";

const NORMAL_VISIBLE_TEXT = "这是普通本地页面的可见正文内容，没有错误浮层时必须回退到通用正文提取。";
const FILLER = "这是用于保证页面无障碍树与正文长度充足的正常说明文字。".repeat(10);

const NEXT_SHADOW_HTML = `<div data-nextjs-dialog="true" role="dialog"><h1 data-nextjs-dialog-header="true">Unhandled Runtime Error</h1><p data-nextjs-error-message="true">${NEXT_ERROR_MSG}</p><div data-nextjs-codeframe-header="true">app/dashboard/page.tsx (42:17)</div><pre data-nextjs-codeframe="true">42 | return payload.renderMetrics.total;</pre><div data-nextjs-call-stack-frame="true">${NEXT_STACK_LINE}</div></div>`;
const VITE_SHADOW_HTML = `<div class="window"><div class="plugin">[plugin:vite:esbuild]</div><div class="message-body">${VITE_ERROR_MSG}</div><div class="file">/src/components/ChartPanel.tsx:19:8</div><pre class="frame">19 | export const broken = === 1;</pre><pre class="stack">${VITE_STACK_LINE}</pre></div>`;

const NEXT_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Next.js 错误测试页</title><body><main><h1>仪表盘</h1><p>${NEXT_BASE_TEXT}</p><p>${FILLER}</p></main><nextjs-portal id="next-portal"></nextjs-portal><script>
window.__pageErrors = [];
window.addEventListener("error", e => window.__pageErrors.push(String(e.message || e.error)));
const host = document.getElementById("next-portal");
const sr = host.attachShadow({ mode: "open" });
sr.innerHTML = ${JSON.stringify(NEXT_SHADOW_HTML)};
</script></body></html>`;

const VITE_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Vite 错误测试页</title><body><main><h1>Vite 预览</h1><p>${VITE_BASE_TEXT}</p><p>${FILLER}</p></main><vite-error-overlay id="vite-overlay"></vite-error-overlay><script>
const host = document.getElementById("vite-overlay");
const sr = host.attachShadow({ mode: "open" });
sr.innerHTML = ${JSON.stringify(VITE_SHADOW_HTML)};
</script></body></html>`;

const NORMAL_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>普通本地页面</title><body><main><article><h1>本地文档主页</h1><p>${NORMAL_VISIBLE_TEXT}</p><p>${FILLER}</p></article></main></body></html>`;

const site = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  if (req.url === "/vite-error") { res.end(VITE_PAGE); return; }
  if (req.url === "/normal") { res.end(NORMAL_PAGE); return; }
  res.end(NEXT_PAGE);
});
await new Promise<void>(done => site.listen(0, "127.0.0.1", done));
const baseUrl = `http://127.0.0.1:${siteAddress(site).port}`;
const nextUrl = `${baseUrl}/nextjs-error`;
const viteUrl = `${baseUrl}/vite-error`;
const normalUrl = `${baseUrl}/normal`;

type Message = { role: string; content?: string | Array<{ text?: string }> | null };
const textOf = (m: Message) => Array.isArray(m.content) ? m.content.map(p => p.text ?? "").join("") : m.content ?? "";
const seenUserPrompts: string[] = [];

const rules: Rule[] = [
  { match: '"requests"', steps: [{ text: '{"scope":"local"}' }] },
  { match: '"goalPage"', steps: [{ text: JSON.stringify({ items: [{ text: "读页面", done: true }], goalOnPage: true, pointedFound: true, status: "done", remaining: "", correction: "" }) }] },
  { match: "Next页报了什么错", steps: [{ text: "Next.js 报错已读到，错误编号 987654。" }] },
  { match: "Vite页报了什么错", steps: [{ text: "Vite 报错已读到。" }] },
  { match: "普通本地页写了什么", steps: [{ text: "普通本地页正文已读到。" }] },
];

const model = await startScriptedModel(rules, undefined, payload => {
  const messages = (payload.messages ?? []) as Message[];
  for (const m of messages) {
    if (m.role === "user") seenUserPrompts.push(textOf(m));
  }
});

const rp = await launchRealPath();
const { checks, check } = createChecks<Json>();
const marker = "[Accessibility tree of the same page";
const extractMainBlock = (prompt: string) => (prompt.includes(marker) ? prompt.split(marker)[0]! : prompt);

try {
  const work = await rp.attach((await rp.targets()).find(t => t.url === "about:blank")!.targetId);
  await rp.cdp.send("Page.navigate", { url: nextUrl }, work);
  await until(async () => await rp.evaluate(work, `document.querySelector("nextjs-portal")?.shadowRoot?.textContent.includes("renderMetrics")`) || undefined, 15_000, "Next.js 错误页加载");

  const panel = await rp.attach(await rp.openSidePanel());
  const items = { inproc_model_config: { provider: "custom", modelId: "fixture", baseUrl: model.baseUrl }, "inproc_cred:custom": { type: "api_key", key: "local-fixture" } };
  await rp.evaluate(panel, `chrome.storage.local.set(${JSON.stringify(items)}).then(() => true)`);
  const ready = 'document.querySelector("#conversation-new")?.disabled===false && document.querySelector("#send-btn")?.disabled===false';
  await until(async () => await rp.evaluate(panel, ready), 60_000, "侧栏就绪");

  await rp.cdp.send("Page.bringToFront", {}, work);
  await rp.click(panel, "#input");
  await rp.typeText(panel, "Next页报了什么错");
  await rp.pressEnter(panel);
  await until(async () => await rp.evaluate(panel, `document.querySelector("#messages")?.textContent.includes("Next.js 报错已读到")`) || undefined, 30_000, "Next.js 回答显示");

  const nextPrompt = seenUserPrompts.filter(p => p.includes("[FRESH PAGE OBSERVATION")).at(-1) ?? "";
  const nextMain = extractMainBlock(nextPrompt);
  check(
    "nextjs-portal Shadow Root 错误信息与堆栈进入首轮预读主正文",
    nextPrompt.includes(marker) && nextMain.includes("Dev Error Overlay (Next.js)") && nextMain.includes(NEXT_ERROR_MSG) && nextMain.includes(NEXT_STACK_LINE),
    { hasMarker: nextPrompt.includes(marker), hasMsg: nextMain.includes(NEXT_ERROR_MSG), hasStack: nextMain.includes(NEXT_STACK_LINE), mainLen: nextMain.length },
  );

  const pinpointCheck = await rp.evaluate(
    panel,
    `(async () => {
      const tabs = await chrome.tabs.query({ url: ${JSON.stringify(nextUrl)} });
      const tab = tabs[0];
      if (!tab?.id) return { ok: false, reason: "no_tab" };
      const identity = await chrome.runtime.sendMessage({ type: "PINPOINT_DOM_TARGET", action: "identity", tabId: tab.id, url: ${JSON.stringify(nextUrl)} });
      if (!identity?.ok || !identity.document) return { ok: false, reason: "no_identity", identity };
      const resolveNum = await chrome.runtime.sendMessage({ type: "PINPOINT_DOM_TARGET", action: "resolve", query: "987654", tabId: tab.id, document: identity.document, url: identity.url });
      const resolveText = await chrome.runtime.sendMessage({ type: "PINPOINT_DOM_TARGET", action: "resolve", query: "ABSENT_DOM_TOKEN_987654", tabId: tab.id, document: identity.document, url: identity.url });
      return { ok: true, identityOk: Boolean(identity.ok), resolveNum, resolveText };
    })()`,
  ) as { ok?: boolean; identityOk?: boolean; resolveNum?: { ok?: boolean; error?: string }; resolveText?: { ok?: boolean; error?: string } } | null;

  const pageStillHealthy = await rp.evaluate(
    work,
    `({ heading: document.querySelector("h1")?.textContent ?? "", errors: Array.isArray(window.__pageErrors) ? window.__pageErrors.length : -1 })`,
  ) as { heading?: string; errors?: number } | null;

  check(
    "sonar-pinpoint 对普通 DOM 中不存在的文本安全返回未命中且不报错不破坏页面",
    Boolean(
      pinpointCheck?.ok &&
      pinpointCheck.identityOk &&
      pinpointCheck.resolveNum?.ok === false &&
      pinpointCheck.resolveText?.ok === false &&
      pageStillHealthy?.heading === "仪表盘" &&
      pageStillHealthy?.errors === 0,
    ),
    { pinpointCheck, pageStillHealthy },
  );

  seenUserPrompts.length = 0;
  await rp.cdp.send("Page.navigate", { url: viteUrl }, work);
  await until(async () => await rp.evaluate(work, `document.querySelector("vite-error-overlay")?.shadowRoot?.textContent.includes("Unexpected token")`) || undefined, 15_000, "Vite 错误页加载");
  await rp.cdp.send("Page.bringToFront", {}, work);
  await rp.click(panel, "#input");
  await rp.typeText(panel, "Vite页报了什么错");
  await rp.pressEnter(panel);
  await until(async () => await rp.evaluate(panel, `document.querySelector("#messages")?.textContent.includes("Vite 报错已读到")`) || undefined, 30_000, "Vite 回答显示");

  const vitePrompt = seenUserPrompts.filter(p => p.includes("[FRESH PAGE OBSERVATION")).at(-1) ?? "";
  const viteMain = extractMainBlock(vitePrompt);
  check(
    "vite-error-overlay Shadow Root 错误信息与堆栈进入首轮预读主正文",
    vitePrompt.includes(marker) && viteMain.includes("Dev Error Overlay (Vite)") && viteMain.includes(VITE_ERROR_MSG) && viteMain.includes(VITE_STACK_LINE),
    { hasMarker: vitePrompt.includes(marker), hasMsg: viteMain.includes(VITE_ERROR_MSG), hasStack: viteMain.includes(VITE_STACK_LINE), mainLen: viteMain.length },
  );

  seenUserPrompts.length = 0;
  await rp.cdp.send("Page.navigate", { url: normalUrl }, work);
  await until(async () => await rp.evaluate(work, `document.title === "普通本地页面"`) || undefined, 15_000, "普通本地页加载");
  await rp.cdp.send("Page.bringToFront", {}, work);
  await rp.click(panel, "#input");
  await rp.typeText(panel, "普通本地页写了什么");
  await rp.pressEnter(panel);
  await until(async () => await rp.evaluate(panel, `document.querySelector("#messages")?.textContent.includes("普通本地页正文已读到")`) || undefined, 30_000, "普通页回答显示");

  const normalPrompt = seenUserPrompts.filter(p => p.includes("[FRESH PAGE OBSERVATION")).at(-1) ?? "";
  const normalMain = extractMainBlock(normalPrompt);
  check(
    "无错误浮层的 127.0.0.1 普通页面回退到 readMainText 且不被劫持",
    normalPrompt.includes(marker) && normalMain.includes(NORMAL_VISIBLE_TEXT) && !normalMain.includes("Dev Error Overlay"),
    { hasMarker: normalPrompt.includes(marker), hasVisible: normalMain.includes(NORMAL_VISIBLE_TEXT), hijacked: normalMain.includes("Dev Error Overlay") },
  );
} catch (error) {
  check("流程完成", false, String(error));
} finally {
  await writeFile(join(out, "result.json"), JSON.stringify({ status: checks.every(c => c.pass) ? "PASS" : "FAIL", checks }, null, 2));
  await rp.close(); await rp.remove(); await model.close();
  await new Promise<void>(end => site.close(() => end()));
}

console.log(`证据：${out}`);
if (checks.some(c => !c.pass)) process.exitCode = 1;
