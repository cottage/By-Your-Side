import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createChecks, REPO, launchRealPath, requireHeadless, siteAddress, until, type Json } from "./harness.mts";
import { startScriptedModel, type Rule } from "./scripted-model.mts";

requireHeadless();

const out = process.env.OUT_DIR ?? join(REPO, "out/acceptance/real-path", `${new Date().toISOString().replace(/[:.]/g, "-")}-reading-usability`);
await mkdir(out, { recursive: true });

const WECHAT_BODY = "微信公众号隐身容器内的核心正文必须完整提取，不受初始化隐藏影响。";
const WECHAT_QR_NOISE = "PC端扫码关注噪音文案";
const WECHAT_REWARD_NOISE = "赞赏作者专属噪音";
const WECHAT_REC_NOISE = "推荐广告文章XYZ";

const ZHIHU_FULL_ANSWER = "折叠在展开阅读全文后面的完整知乎回答正文，用于验证直接从初始数据读取并绕过登录弹窗。";
const ZHIHU_LOGIN_NOISE = "登录知乎即可查看完整回答弹窗文案";

const ARXIV_ABS_TEXT = "We introduce a deterministic site-fetcher layer that reads structured paper metadata directly.";
const ARXIV_HTML_MATH_NOISE = "italic_a less italic_b start_POSTSUPERSCRIPT 2 end_POSTSUPERSCRIPT";
const ARXIV_TOC_NOISE = "导航目录噪音条目";

const X_FOCAL_TEXT = "Focal tweet body explaining deterministic thread extraction.";
const X_QUOTED_TEXT = "Quoted benchmark card showing lower latency.";
const X_SIDEBAR_NOISE = "Who to follow What's happening Trending sidebar noise";
const X_FALLBACK_TEXT = "当 X 页面没有推文节点时必须静默回退到通用正文提取。";
const FILLER = "这是用于保证普通回退页面无障碍树和正文长度充足的正常段落文字。".repeat(10);

const WECHAT_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>微信文章页</title><body>
<div id="page-root">
<h1 id="activity-name">浏览器确定性阅读实战</h1>
<a id="js_name">系统工程笔记</a>
<em id="publish_time">2026-12-14</em>
<div id="js_content" style="visibility: hidden; opacity: 0;">
  <section><p>${WECHAT_BODY}</p><p>第二段补充说明了嵌套容器的稳定解析。</p></section>
  <div class="qr_code_pc"><p>${WECHAT_QR_NOISE}</p></div>
  <div class="reward_area"><p>${WECHAT_REWARD_NOISE}</p></div>
  <p>喜欢此内容的人还喜欢</p>
  <p>${WECHAT_REC_NOISE}</p>
</div>
</div></body></html>`;

const ZHIHU_INITIAL_DATA = JSON.stringify({
  initialState: {
    entities: {
      questions: {
        "10001": {
          id: 10001,
          title: "如何评价确定性正文直取？",
          detail: "<p>希望能绕过展开阅读全文与登录遮罩。</p>",
          answerCount: 2,
        },
      },
      answers: {
        "20002": {
          id: 20002,
          question: { id: 10001 },
          author: { name: "测试答主甲" },
          voteupCount: 420,
          updatedTime: 1734000000,
          content: `<p>${ZHIHU_FULL_ANSWER}</p>`,
        },
        "20003": {
          id: 20003,
          question: { id: 10001 },
          author: { name: "测试答主乙" },
          voteupCount: 88,
          updatedTime: 1733900000,
          content: "<p>第二条回答也应完整保留。</p>",
        },
      },
    },
  },
});

const ZHIHU_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>知乎问题测试页</title><body>
<main>
  <h1 class="QuestionHeader-title">如何评价确定性正文直取？</h1>
  <div class="AnswerItem"><div class="RichContent-inner">仅显示折叠摘要... 展开阅读全文</div></div>
</main>
<div class="Modal-wrapper" role="dialog"><p>${ZHIHU_LOGIN_NOISE}</p></div>
<script id="js-initialData" type="text/json">${ZHIHU_INITIAL_DATA}</script>
</body></html>`;

const ARXIV_ABS_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>[2612.01234] Deterministic Paper</title><body>
<main>
  <h1 class="title mathjax"><span class="descriptor">Title:</span>Deterministic Web Readers</h1>
  <div class="authors"><span class="descriptor">Authors:</span><a href="/a/1">Alice Smith</a>, <a href="/a/2">Bob Lee</a></div>
  <div class="dateline">[Submitted on 14 Dec 2026]</div>
  <table>
    <tr><td class="tablecell comments">14 pages, 5 figures</td></tr>
    <tr><td class="tablecell subjects">Computation and Language (cs.CL)</td></tr>
  </table>
  <blockquote class="abstract mathjax"><span class="descriptor">Abstract:</span>${ARXIV_ABS_TEXT}</blockquote>
  <a class="download-pdf" href="/pdf/2612.01234">Download PDF</a>
  <a id="latexml-download-link" href="/html/2612.01234v1">HTML (experimental)</a>
</main>
</body></html>`;

const ARXIV_HTML_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Deterministic Web Readers (HTML)</title><body>
<article class="ltx_document">
  <nav class="ltx_TOC"><ul><li>${ARXIV_TOC_NOISE}</li></ul></nav>
  <h1 class="ltx_title ltx_title_document">Deterministic Web Readers</h1>
  <div class="ltx_authors"><span class="ltx_personname">Alice Smith</span><span class="ltx_personname">Bob Lee</span></div>
  <div class="ltx_abstract"><h6>Abstract</h6><p>${ARXIV_ABS_TEXT}</p></div>
  <section class="ltx_section">
    <h2>1 Method</h2>
    <p>Inequality <math alttext="a &lt; b^{2}"><semantics><mrow><mi>a</mi><mo>&lt;</mo><msup><mi>b</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">a &lt; b^{2}</annotation><annotation encoding="application/x-llamapun">${ARXIV_HTML_MATH_NOISE}</annotation></semantics></math> holds throughout.</p>
  </section>
</article>
</body></html>`;

const X_THREAD_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Alice on X</title><body>
<main>
  <div data-testid="primaryColumn">
    <article data-testid="tweet">
      <div data-testid="User-Name"><span>Alice Chen</span><span>@alice</span></div>
      <a href="/alice/status/9001"><time datetime="2026-12-14T09:00:00Z">2h</time></a>
      <div data-testid="tweetText">${X_FOCAL_TEXT}</div>
      <div data-testid="quoteTweet">
        <div data-testid="User-Name"><span>Bob Lin</span><span>@bob</span></div>
        <div data-testid="tweetText">${X_QUOTED_TEXT}</div>
      </div>
    </article>
    <article data-testid="tweet">
      <div data-testid="User-Name"><span>Alice Chen</span><span>@alice</span></div>
      <a href="/alice/status/9001"><time datetime="2026-12-14T09:00:00Z">2h</time></a>
      <div data-testid="tweetText">${X_FOCAL_TEXT}</div>
    </article>
  </div>
  <div data-testid="sidebarColumn"><aside><h2>What's happening</h2><p>${X_SIDEBAR_NOISE}</p></aside></div>
</main>
</body></html>`;

const X_FALLBACK_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>X 空推文回退测试</title><body>
<main><article><h1>普通回退页面</h1><p>${X_FALLBACK_TEXT}</p><p>${FILLER}</p></article></main>
</body></html>`;

const site = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  const path = (req.url ?? "/").split("?")[0]!;
  if (path.startsWith("/s/")) { res.end(WECHAT_PAGE); return; }
  if (path.startsWith("/question/")) { res.end(ZHIHU_PAGE); return; }
  if (path.startsWith("/abs/")) { res.end(ARXIV_ABS_PAGE); return; }
  if (path.startsWith("/html/")) { res.end(ARXIV_HTML_PAGE); return; }
  if (path === "/alice/status/9003") { res.end(X_FALLBACK_PAGE); return; }
  res.end(X_THREAD_PAGE);
});
await new Promise<void>(done => site.listen(0, "127.0.0.1", done));
const port = siteAddress(site).port;

const wechatUrl = `http://mp.weixin.qq.com:${port}/s/demo-wechat-article`;
const zhihuUrl = `http://www.zhihu.com:${port}/question/10001/answer/20002`;
const arxivAbsUrl = `http://arxiv.org:${port}/abs/2612.01234`;
const arxivHtmlUrl = `http://arxiv.org:${port}/html/2612.01234v1`;
const xThreadUrl = `http://mobile.x.com:${port}/alice/status/9001`;
const xFallbackUrl = `http://mobile.x.com:${port}/alice/status/9003`;

type Message = { role: string; content?: string | Array<{ text?: string }> | null };
const textOf = (m: Message) => Array.isArray(m.content) ? m.content.map(p => p.text ?? "").join("") : m.content ?? "";
const seenUserPrompts: string[] = [];

const rules: Rule[] = [
  { match: '"requests"', steps: [{ text: '{"scope":"local"}' }] },
  { match: '"goalPage"', steps: [{ text: JSON.stringify({ items: [{ text: "读页面", done: true }], goalOnPage: true, pointedFound: true, status: "done", remaining: "", correction: "" }) }] },
  { match: "微信页写了什么", steps: [{ text: "微信正文已读到。" }] },
  { match: "知乎页写了什么", steps: [{ text: "知乎回答已读到。" }] },
  { match: "论文摘要写了什么", steps: [{ text: "论文摘要已读到。" }] },
  { match: "论文HTML写了什么", steps: [{ text: "论文HTML已读到。" }] },
  { match: "推文写了什么", steps: [{ text: "推文已读到。" }] },
  { match: "空推文页写了什么", steps: [{ text: "回退正文已读到。" }] },
];

const model = await startScriptedModel(rules, undefined, payload => {
  const messages = (payload.messages ?? []) as Message[];
  for (const m of messages) {
    if (m.role === "user") seenUserPrompts.push(textOf(m));
  }
});

const rp = await launchRealPath({
  chromeArgs: [
    "--host-resolver-rules=MAP mp.weixin.qq.com 127.0.0.1, MAP www.zhihu.com 127.0.0.1, MAP arxiv.org 127.0.0.1, MAP mobile.x.com 127.0.0.1",
    "--no-proxy-server",
  ],
});
const { checks, check } = createChecks<Json>();
const freshMarker = "[FRESH PAGE OBSERVATION";
const marker = "[Accessibility tree of the same page";
const extractMainBlock = (prompt: string) => {
  const fromFresh = prompt.includes(freshMarker) ? prompt.slice(prompt.indexOf(freshMarker)) : prompt;
  return fromFresh.includes(marker) ? fromFresh.split(marker)[0]! : fromFresh;
};

try {
  const work = await rp.attach((await rp.targets()).find(t => t.url === "about:blank")!.targetId);
  await rp.cdp.send("Page.navigate", { url: wechatUrl }, work);
  await until(async () => await rp.evaluate(work, `document.getElementById("activity-name")?.textContent.includes("浏览器确定性阅读实战")`) || undefined, 15_000, "微信测试页加载");

  const panel = await rp.attach(await rp.openSidePanel());
  const items = { inproc_model_config: { provider: "custom", modelId: "fixture", baseUrl: model.baseUrl }, "inproc_cred:custom": { type: "api_key", key: "local-fixture" } };
  await rp.evaluate(panel, `chrome.storage.local.set(${JSON.stringify(items)}).then(() => true)`);
  const ready = 'document.querySelector("#conversation-new")?.disabled===false && document.querySelector("#send-btn")?.disabled===false';
  await until(async () => await rp.evaluate(panel, ready), 60_000, "侧栏就绪");

  const askAndReadMain = async (url: string, waitExpr: string, question: string, expectedReply: string) => {
    seenUserPrompts.length = 0;
    await rp.cdp.send("Page.navigate", { url }, work);
    await until(async () => await rp.evaluate(work, waitExpr) || undefined, 15_000, `页面加载: ${url}`);
    await rp.evaluate(work, `(() => {
      const target = document.querySelector("#page-root, main, article.ltx_document");
      window.__mutations = 0;
      if (target) {
        new MutationObserver(recs => { window.__mutations += recs.length; }).observe(target, { subtree: true, childList: true, attributes: true, characterData: true });
      }
      return Boolean(target);
    })()`);
    await rp.cdp.send("Page.bringToFront", {}, work);
    await rp.click(panel, "#input");
    await rp.typeText(panel, question);
    await rp.pressEnter(panel);
    await until(
      async () => await rp.evaluate(panel, `document.querySelector("#messages")?.textContent.includes(${JSON.stringify(expectedReply)}) && ${ready}`) || undefined,
      30_000,
      `回答显示: ${expectedReply}`,
    );
    const prompt = seenUserPrompts.filter(p => p.includes(freshMarker) && !p.startsWith("USER REQUEST:")).at(-1) ?? "";
    const mutations = Number(await rp.evaluate(work, `window.__mutations ?? -1`));
    return { prompt, main: extractMainBlock(prompt), mutations };
  };

  const wechatRes = await askAndReadMain(wechatUrl, `document.getElementById("js_content") !== null`, "微信页写了什么", "微信正文已读到");
  check(
    "WeChat 直取跳过 visibility:hidden 读取正文并清理二维码与推荐噪音且零 DOM 改写",
    wechatRes.main.includes("浏览器确定性阅读实战") &&
      wechatRes.main.includes("系统工程笔记") &&
      wechatRes.main.includes(WECHAT_BODY) &&
      !wechatRes.main.includes(WECHAT_QR_NOISE) &&
      !wechatRes.main.includes(WECHAT_REWARD_NOISE) &&
      !wechatRes.main.includes(WECHAT_REC_NOISE) &&
      wechatRes.mutations === 0,
    { mainLen: wechatRes.main.length, hasBody: wechatRes.main.includes(WECHAT_BODY), mutations: wechatRes.mutations },
  );

  const zhihuRes = await askAndReadMain(zhihuUrl, `document.getElementById("js-initialData") !== null`, "知乎页写了什么", "知乎回答已读到");
  check(
    "Zhihu 直取绕过展开全文与登录弹窗读取完整回答且零 DOM 改写",
    zhihuRes.main.includes("如何评价确定性正文直取？") &&
      zhihuRes.main.includes(ZHIHU_FULL_ANSWER) &&
      zhihuRes.main.includes("测试答主甲") &&
      !zhihuRes.main.includes(ZHIHU_LOGIN_NOISE) &&
      zhihuRes.mutations === 0,
    { mainLen: zhihuRes.main.length, hasFull: zhihuRes.main.includes(ZHIHU_FULL_ANSWER), hasLoginNoise: zhihuRes.main.includes(ZHIHU_LOGIN_NOISE), mutations: zhihuRes.mutations },
  );

  const arxivAbsRes = await askAndReadMain(arxivAbsUrl, `document.querySelector("blockquote.abstract") !== null`, "论文摘要写了什么", "论文摘要已读到");
  check(
    "arXiv /abs 提取标题、作者、日期、学科、备注、摘要与 PDF/HTML 链接且零 DOM 改写",
    arxivAbsRes.main.includes("# Deterministic Web Readers") &&
      arxivAbsRes.main.includes("Alice Smith, Bob Lee") &&
      arxivAbsRes.main.includes("Submitted on 14 Dec 2026") &&
      arxivAbsRes.main.includes("cs.CL") &&
      arxivAbsRes.main.includes("14 pages, 5 figures") &&
      arxivAbsRes.main.includes(ARXIV_ABS_TEXT) &&
      arxivAbsRes.main.includes("/pdf/2612.01234") &&
      arxivAbsRes.main.includes("/html/2612.01234v1") &&
      arxivAbsRes.mutations === 0,
    { mainLen: arxivAbsRes.main.length, mutations: arxivAbsRes.mutations },
  );

  const arxivHtmlRes = await askAndReadMain(arxivHtmlUrl, `document.querySelector("article.ltx_document") !== null`, "论文HTML写了什么", "论文HTML已读到");
  check(
    "arXiv /html 提取章节与公式并清理 LaTeX annotation 噪音与目录 chrome 且零 DOM 改写",
    arxivHtmlRes.main.includes("# Deterministic Web Readers") &&
      arxivHtmlRes.main.includes("## 1 Method") &&
      arxivHtmlRes.main.includes("a < b^{2}") &&
      !arxivHtmlRes.main.includes("italic_a") &&
      !arxivHtmlRes.main.includes(ARXIV_TOC_NOISE) &&
      arxivHtmlRes.mutations === 0,
    { mainLen: arxivHtmlRes.main.length, hasMath: arxivHtmlRes.main.includes("a < b^{2}"), hasTocNoise: arxivHtmlRes.main.includes(ARXIV_TOC_NOISE), mutations: arxivHtmlRes.mutations },
  );

  const xThreadRes = await askAndReadMain(xThreadUrl, `document.querySelector('article[data-testid="tweet"]') !== null`, "推文写了什么", "推文已读到");
  check(
    "X 推文提取主推文与引用卡、去重重复推文并过滤右侧栏噪音且零 DOM 改写",
    xThreadRes.main.includes(X_FOCAL_TEXT) &&
      xThreadRes.main.includes(X_QUOTED_TEXT) &&
      xThreadRes.main.includes("Alice Chen (@alice)") &&
      xThreadRes.main.match(new RegExp(X_FOCAL_TEXT, "g"))?.length === 1 &&
      !xThreadRes.main.includes("Who to follow") &&
      !xThreadRes.main.includes("What's happening") &&
      xThreadRes.mutations === 0,
    { mainLen: xThreadRes.main.length, hasFocal: xThreadRes.main.includes(X_FOCAL_TEXT), hasQuoted: xThreadRes.main.includes(X_QUOTED_TEXT), mutations: xThreadRes.mutations },
  );

  const xFallbackRes = await askAndReadMain(xFallbackUrl, `document.title === "X 空推文回退测试"`, "空推文页写了什么", "回退正文已读到");
  check(
    "X 页面无推文节点时静默回退 readMainText 读取可见正文",
    xFallbackRes.main.includes(X_FALLBACK_TEXT) && xFallbackRes.mutations === 0,
    { hasFallback: xFallbackRes.main.includes(X_FALLBACK_TEXT), mutations: xFallbackRes.mutations },
  );

  await rp.click(panel, "#conversation-new");
  const focusImmediate = await rp.evaluate(panel, `({ id: document.activeElement?.id ?? "", tag: document.activeElement?.tagName ?? "" })`) as { id: string; tag: string };
  await until(async () => await rp.evaluate(panel, ready), 15_000, "新建会话就绪");
  const focusAfterCreate = await rp.evaluate(panel, `({ id: document.activeElement?.id ?? "", tag: document.activeElement?.tagName ?? "" })`) as { id: string; tag: string };
  await rp.typeText(panel, "新建会话立即输入不丢字");
  const typedAfterNew = String(await rp.evaluate(panel, `document.querySelector("#input")?.value ?? ""`));
  check(
    "点击新建会话按钮后焦点落回 #input 且立即输入完整落入输入框",
    focusImmediate.id === "input" && focusAfterCreate.id === "input" && typedAfterNew === "新建会话立即输入不丢字",
    { focusImmediate, focusAfterCreate, typedAfterNew },
  );

  await rp.click(panel, "#conversation-switcher");
  await until(async () => await rp.evaluate(panel, `!document.querySelector("#conversation-menu")?.hidden && document.querySelectorAll('#conversation-menu button[data-conversation-id]').length >= 2`) || undefined, 10_000, "会话菜单展开");
  await rp.evaluate(panel, `(() => {
    const items = [...document.querySelectorAll('#conversation-menu button[data-conversation-id]')];
    const target = items.find(btn => btn.getAttribute("aria-checked") !== "true");
    target?.click();
    return Boolean(target);
  })()`);
  await until(async () => await rp.evaluate(panel, `document.querySelector("#conversation-menu")?.hidden === true && ${ready}`) || undefined, 10_000, "切换会话完成");
  const focusAfterSwitch = await rp.evaluate(panel, `({ id: document.activeElement?.id ?? "", tag: document.activeElement?.tagName ?? "" })`) as { id: string; tag: string };
  await rp.typeText(panel, "切换后直接打字");
  const typedAfterSwitch = String(await rp.evaluate(panel, `document.querySelector("#input")?.value ?? ""`));
  check(
    "从会话菜单切换会话后焦点落回 #input 且立即输入不丢字",
    focusAfterSwitch.id === "input" && typedAfterSwitch.includes("切换后直接打字"),
    { focusAfterSwitch, typedAfterSwitch },
  );

  await rp.click(panel, "#memory-open");
  await until(async () => await rp.evaluate(panel, `document.querySelector("#memory-drawer")?.hidden === false`) || undefined, 10_000, "记忆抽屉打开");
  await rp.evaluate(panel, `(() => {
    const target = document.querySelector("#memory-drawer input, #memory-drawer button");
    if (target instanceof HTMLElement) target.focus();
    const newBtn = document.querySelector("#conversation-new");
    if (newBtn instanceof HTMLButtonElement) newBtn.click();
    return true;
  })()`);
  await until(async () => await rp.evaluate(panel, ready), 15_000, "抽屉打开时新建会话就绪");
  const focusWithDrawerOpen = await rp.evaluate(panel, `({ drawerOpen: !document.querySelector("#memory-drawer")?.hidden, activeId: document.activeElement?.id ?? "", activeTag: document.activeElement?.tagName ?? "" })`) as { drawerOpen: boolean; activeId: string; activeTag: string };
  check(
    "记忆抽屉打开时不抢焦点到 #input",
    focusWithDrawerOpen.drawerOpen === true && focusWithDrawerOpen.activeId !== "input",
    focusWithDrawerOpen,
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
