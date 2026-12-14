import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createChecks, REPO, launchRealPath, requireHeadless, siteAddress, until, type Json } from "./harness.mts";
import { startScriptedModel, type Rule } from "./scripted-model.mts";

requireHeadless();

const out = process.env.OUT_DIR ?? join(REPO, "out/acceptance/real-path", `${new Date().toISOString().replace(/[:.]/g, "-")}-ops-usability`);
await mkdir(out, { recursive: true });

const SECRET_TOKEN = "sk_test_12345";
const SECRET_FRAG = "frag_secret_999";
const PIXEL_SECRET = "sk_test_pixel_999";
const HIDDEN_SECRET = "sk_test_hidden_888";
const LOCAL_SECRET = "local_secret_777";
const FRAME_TITLE = "Secure card payment input";
const LOCAL_TITLE = "Local widget";

const embedSite = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0] ?? "/";
  const body = path === "/elements/card"
    ? `<!doctype html><meta charset="utf-8"><form><input aria-label="Card number" placeholder="4242"></form>`
    : `<!doctype html><meta charset="utf-8"><p>embed</p>`;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
});
await new Promise<void>(done => embedSite.listen(0, "127.0.0.1", done));
const embedOrigin = `http://127.0.0.1:${siteAddress(embedSite).port}`;

const mainSite = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0] ?? "/";
  if (path === "/same-frame") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><meta charset="utf-8"><p>Same origin frame content</p>`);
    return;
  }
  if (path === "/ordinary") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
      `<!doctype html><html lang="en"><meta charset="utf-8"><title>Ordinary Page</title><body><main><h1>Ordinary Page</h1><p>This page has no cross-origin embedded forms.</p><iframe id="local-frame" title="${LOCAL_TITLE}" src="/same-frame?session_token=${LOCAL_SECRET}" width="320" height="120" style="display:block;border:1px solid #ccc"></iframe></main></body></html>`,
    );
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Checkout Page</title><body><main><h1>Order Checkout</h1><p>Complete your details below.</p><iframe id="payment-frame" title="${FRAME_TITLE}" src="${embedOrigin}/elements/card?client_secret=${SECRET_TOKEN}#${SECRET_FRAG}" width="380" height="180" style="display:block;border:0"></iframe><iframe id="tiny-tracker" title="Tiny Tracker" src="${embedOrigin}/pixel?client_secret=${PIXEL_SECRET}" width="1" height="1" style="border:0"></iframe><iframe id="hidden-frame" title="Hidden Frame" src="${embedOrigin}/hidden?client_secret=${HIDDEN_SECRET}" width="360" height="180" style="display:none"></iframe></main></body></html>`,
  );
});
await new Promise<void>(done => mainSite.listen(0, "127.0.0.1", done));
const mainOrigin = `http://127.0.0.1:${siteAddress(mainSite).port}`;

type Message = { role?: string; content?: unknown };
type Payload = { tools?: unknown[]; messages?: Message[] };
const payloads: Payload[] = [];
const textOf = (content: unknown): string => typeof content === "string"
  ? content
  : Array.isArray(content)
    ? content.map(part => part && typeof part === "object" && "text" in part ? String(part.text) : "").join("")
    : "";

const unwrapJson = <T,>(receipt: string): T | null => {
  const inner = /<page-content\b[^>]*>\n([\s\S]*?)\n<\/page-content>/.exec(receipt)?.[1] ?? receipt;
  const start = inner.indexOf("{");
  const end = inner.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(inner.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
};

const ASK_CHECKOUT = "检查嵌入表单页与脚本执行";
const DONE_CHECKOUT = "嵌入表单页检查完成。";
const ASK_ORDINARY = "检查普通同源页面";
const DONE_ORDINARY = "普通同源页面检查完成。";

const ARROW_PROGRAM = `async () => {
  const snap = await browser.snapshot();
  const frames = await browser.readElements({ selector: "#payment-frame" });
  const first = frames.elements[0] || null;
  return {
    hasNotice: snap.text.includes("Cross-origin iframes on this page"),
    frameCount: frames.total,
    crossOrigin: first ? first.crossOrigin : null,
    src: first ? first.src : null,
    frameTitle: first ? first.frameTitle : null,
  };
};`;

const IIFE_PROGRAM = `(async () => {
  const frames = await browser.readElements({ selector: "#payment-frame" });
  return { total: frames.total, title: frames.elements[0]?.frameTitle ?? null };
})()`;

const rules: Rule[] = [
  { match: '"requests"', steps: [{ text: '{"scope":"local"}' }] },
  { match: '"goalPage"', steps: [{ text: JSON.stringify({ items: [{ text: "检查页面", done: true }], goalOnPage: true, pointedFound: true, status: "done", remaining: "", correction: "" }) }] },
  { match: '"lastReply"', steps: [{ text: JSON.stringify({ items: [{ text: "检查页面", done: true }], status: "done", remaining: "" }) }] },
  {
    match: ASK_CHECKOUT,
    steps: [
      { tool: { name: "read_elements", args: { selector: "iframe" } } },
      { tool: { name: "snapshot", args: {} } },
      { tool: { name: "browser_run", args: { label: "箭头函数执行", code: ARROW_PROGRAM } } },
      { tool: { name: "browser_run", args: { label: "IIFE 执行", code: IIFE_PROGRAM } } },
      { text: DONE_CHECKOUT },
    ],
  },
  {
    match: ASK_ORDINARY,
    steps: [
      { tool: { name: "read_elements", args: { selector: "iframe" } } },
      { tool: { name: "snapshot", args: {} } },
      { text: DONE_ORDINARY },
    ],
  },
];

const model = await startScriptedModel(rules, undefined, payload => {
  payloads.push(payload as Payload);
});

const receiptsFor = (ask: string): string[] => {
  const last = payloads.findLast(p => p.tools?.length && p.messages?.some(m => m.role === "user" && textOf(m.content).includes(ask)));
  const messages = last?.messages ?? [];
  const at = messages.findLastIndex(m => m.role === "user" && textOf(m.content).includes(ask));
  return at < 0 ? [] : messages.slice(at + 1).filter(m => m.role === "tool").map(m => textOf(m.content));
};

const rp = await launchRealPath();
const { checks, check } = createChecks<Json>();

type ElementsPayload = {
  total: number;
  elements: Array<{ tagName: string; visible: boolean; src?: string; frameTitle?: string; crossOrigin?: boolean }>;
};

type ProgramPayload = {
  value: Record<string, unknown> | null;
  steps: number;
};

try {
  const work = await rp.attach((await rp.targets()).find(t => t.url === "about:blank")!.targetId);
  await rp.cdp.send("Page.navigate", { url: `${mainOrigin}/checkout` }, work);
  await until(async () => await rp.evaluate(work, `document.title === "Checkout Page" && document.querySelectorAll("iframe").length === 3`) || undefined, 15_000, "跨源测试页加载");

  const panel = await rp.attach(await rp.openSidePanel());
  const items = { inproc_model_config: { provider: "custom", modelId: "fixture", baseUrl: model.baseUrl }, "inproc_cred:custom": { type: "api_key", key: "local-fixture" } };
  await rp.evaluate(panel, `chrome.storage.local.set(${JSON.stringify(items)}).then(() => true)`);
  const ready = 'document.querySelector("#conversation-new")?.disabled===false && document.querySelector("#send-btn")?.disabled===false';
  await until(async () => await rp.evaluate(panel, ready), 60_000, "侧栏就绪");

  await rp.cdp.send("Page.bringToFront", {}, work);
  await rp.click(panel, "#input");
  await rp.typeText(panel, ASK_CHECKOUT);
  await rp.pressEnter(panel);
  await until(async () => await rp.evaluate(panel, `document.querySelector("#messages")?.textContent.includes(${JSON.stringify(DONE_CHECKOUT)})`) || undefined, 60_000, "第一阶段回答显示");

  const checkoutReceipts = receiptsFor(ASK_CHECKOUT);
  const readElementsRaw = checkoutReceipts[0] ?? "";
  const snapshotRaw = checkoutReceipts[1] ?? "";
  const arrowProgramRaw = checkoutReceipts[2] ?? "";
  const iifeProgramRaw = checkoutReceipts[3] ?? "";

  const parsedElements = unwrapJson<ElementsPayload>(readElementsRaw);
  const paymentEl = parsedElements?.elements?.[0];
  const expectedCardSrc = `${embedOrigin}/elements/card`;
  const noCheckoutSecrets = ![SECRET_TOKEN, SECRET_FRAG, PIXEL_SECRET, HIDDEN_SECRET, "client_secret"].some(s => readElementsRaw.includes(s));

  check(
    "read_elements(iframe) 报告 crossOrigin、frameTitle 与去参去锚点 src 且不泄露敏感参数",
    parsedElements?.total === 3
      && paymentEl?.tagName === "iframe"
      && paymentEl?.visible === true
      && paymentEl?.crossOrigin === true
      && paymentEl?.frameTitle === FRAME_TITLE
      && paymentEl?.src === expectedCardSrc
      && noCheckoutSecrets,
    { total: parsedElements?.total ?? null, paymentEl: (paymentEl ?? null) as Json, noCheckoutSecrets },
  );

  const noSnapshotSecrets = ![SECRET_TOKEN, SECRET_FRAG, PIXEL_SECRET, HIDDEN_SECRET, "client_secret"].some(s => snapshotRaw.includes(s));
  const snapshotHasVisibleOnly = snapshotRaw.includes("[Cross-origin iframes on this page")
    && snapshotRaw.includes(expectedCardSrc)
    && snapshotRaw.includes(FRAME_TITLE)
    && snapshotRaw.includes("380x180")
    && !snapshotRaw.includes("/pixel")
    && !snapshotRaw.includes("/hidden");

  check(
    "snapshot 附带可见跨源 iframe 提示、忽略隐形/极小帧且不泄露敏感参数",
    snapshotHasVisibleOnly && noSnapshotSecrets,
    { snapshotHasVisibleOnly, noSnapshotSecrets, tail: snapshotRaw.slice(-360) },
  );

  const arrowResult = unwrapJson<ProgramPayload>(arrowProgramRaw);
  const arrowVal = arrowResult?.value;
  check(
    "browser_run 顶层 async () => {} 自动执行全部步骤并返回真实结果",
    arrowResult?.steps === 2
      && arrowVal?.hasNotice === true
      && arrowVal?.frameCount === 1
      && arrowVal?.crossOrigin === true
      && arrowVal?.src === expectedCardSrc
      && arrowVal?.frameTitle === FRAME_TITLE,
    { arrowResult: (arrowResult ?? null) as Json },
  );

  const iifeResult = unwrapJson<ProgramPayload>(iifeProgramRaw);
  check(
    "browser_run 顶层已调用 IIFE 只执行一次并返回真实结果",
    iifeResult?.steps === 1
      && iifeResult?.value?.total === 1
      && iifeResult?.value?.title === FRAME_TITLE,
    { iifeResult: (iifeResult ?? null) as Json },
  );

  await rp.cdp.send("Page.navigate", { url: `${mainOrigin}/ordinary` }, work);
  await until(async () => await rp.evaluate(work, `document.title === "Ordinary Page" && document.querySelectorAll("iframe").length === 1`) || undefined, 15_000, "普通同源页加载");

  await rp.cdp.send("Page.bringToFront", {}, work);
  await rp.click(panel, "#input");
  await rp.typeText(panel, ASK_ORDINARY);
  await rp.pressEnter(panel);
  await until(async () => await rp.evaluate(panel, `document.querySelector("#messages")?.textContent.includes(${JSON.stringify(DONE_ORDINARY)})`) || undefined, 60_000, "第二阶段回答显示");

  const ordinaryReceipts = receiptsFor(ASK_ORDINARY);
  const ordinaryElementsRaw = ordinaryReceipts[0] ?? "";
  const ordinarySnapshotRaw = ordinaryReceipts[1] ?? "";
  const ordinaryParsed = unwrapJson<ElementsPayload>(ordinaryElementsRaw);
  const localEl = ordinaryParsed?.elements?.[0];
  const noLocalSecret = !ordinaryElementsRaw.includes(LOCAL_SECRET) && !ordinaryElementsRaw.includes("session_token");

  check(
    "同源 iframe 报告 crossOrigin=false 且同样剥离查询参数",
    ordinaryParsed?.total === 1
      && localEl?.crossOrigin === false
      && localEl?.frameTitle === LOCAL_TITLE
      && localEl?.src === `${mainOrigin}/same-frame`
      && noLocalSecret,
    { localEl: (localEl ?? null) as Json, noLocalSecret },
  );

  check(
    "无跨源 iframe 的普通页面 snapshot 不附加跨源提示",
    ordinarySnapshotRaw.includes("Ordinary Page") && !ordinarySnapshotRaw.includes("Cross-origin iframes on this page"),
    { hasTitle: ordinarySnapshotRaw.includes("Ordinary Page"), hasNotice: ordinarySnapshotRaw.includes("Cross-origin iframes on this page") },
  );
} catch (error) {
  check("流程完成", false, String(error));
} finally {
  await writeFile(join(out, "result.json"), JSON.stringify({ status: checks.every(c => c.pass) ? "PASS" : "FAIL", checks }, null, 2));
  await rp.close();
  await rp.remove();
  await model.close();
  mainSite.closeAllConnections();
  embedSite.closeAllConnections();
  await new Promise<void>(end => mainSite.close(() => end()));
  await new Promise<void>(end => embedSite.close(() => end()));
}

console.log(`证据：${out}`);
if (checks.some(c => !c.pass)) process.exitCode = 1;
