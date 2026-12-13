import assert from "node:assert/strict";
import { evaluateCursorPrivacy, needsCursorScreenshot, normalizeCursorRef, sanitizeCursorAnswer, sanitizeCursorFills } from "./cursor-ask.js";

const sensitiveSites = [
  { url: "https://mybank.cmbchina.com/transfer", pwd: false, text: "转出卡号 6222021234567890" },
  { url: "https://mail.google.com/mail/u/0/#inbox/123", pwd: false, text: "2026 年度调薪通知" },
  { url: "https://org.feishu.cn/messenger/456", pwd: false, text: "内部预算讨论" },
  { url: "https://app.slack.com/client/T1/D2", pwd: false, text: "prod incident" },
  { url: "https://www.notion.so/private-page", pwd: false, text: "个人财务记录" },
  { url: "https://docs.google.com/document/d/1abc/edit", pwd: false, text: "保密协议草稿" },
  { url: "https://console.aws.amazon.com/iam/keys", pwd: false, text: "AKIAIOSFODNN7EXAMPLE" },
  { url: "https://dashboard.stripe.com/apikeys", pwd: false, text: "sk-live_9988776655443322" },
  { url: "https://sso.corp.example.com/portal", pwd: true, text: "请输入账号密码" },
  { url: "https://internal.ops.example.com/debug", pwd: false, text: "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload" },
];

for (const site of sensitiveSites) {
  const verdict = evaluateCursorPrivacy({ url: site.url, hasPasswordInput: site.pwd, visibleTextSample: site.text });
  assert.equal(verdict.blocked, true, `must dual-block unscoped sensitive site: ${site.url}`);
}

const scopedOfficeSites = [
  "https://www.notion.so/team-roadmap",
  "https://docs.google.com/spreadsheets/d/1abc/edit",
  "https://app.slack.com/client/T1/C2",
  "https://org.feishu.cn/docx/xyz",
];

for (const url of scopedOfficeSites) {
  const ok = evaluateCursorPrivacy({ url, hasPasswordInput: false, visibleTextSample: "周六晚 7 点，一共 6 个人", scopedByUser: true });
  assert.equal(ok.blocked, false, `user-pointed non-secret block should not nag on office site: ${url}`);

  const secretBlocked = evaluateCursorPrivacy({ url, hasPasswordInput: false, visibleTextSample: "密钥 sk-live_9988776655443322", scopedByUser: true });
  assert.equal(secretBlocked.blocked, true, `secret inside pointed block must still block: ${url}`);
}

assert.equal(
  evaluateCursorPrivacy({ url: "https://mybank.cmbchina.com/account", hasPasswordInput: false, visibleTextSample: "余额查询", scopedByUser: true }).blocked,
  true,
  "banking hosts must still require consent even when scoped",
);

const publicDocs = [
  "https://docs.github.com/en/apps/oauth-apps/auth/tokens",
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Authentication",
  "https://docs.stripe.com/api/tokens",
  "https://nextjs.org/docs/app/building-your-application/authentication",
  "https://github.com/openai/codex/pull/42",
  "https://example.com/pricing",
];

for (const url of publicDocs) {
  const verdict = evaluateCursorPrivacy({ url, hasPasswordInput: false, visibleTextSample: "公开技术文档内容" });
  assert.equal(verdict.blocked, false, `must not false-positive block doc site: ${url}`);
}

assert.equal(needsCursorScreenshot({ question: "这个柱子什么颜色？", hover: { x: 100, y: 100, tag: "div", text: "图表" } }), true);
assert.equal(needsCursorScreenshot({ question: "这里是什么意思？", hover: { x: 100, y: 100, tag: "canvas", text: "" } }), true);
assert.equal(needsCursorScreenshot({ question: "周四为什么涨了？", hover: { x: 100, y: 100, tag: "div", text: "" }, hasRegionTarget: true }), true);
assert.equal(needsCursorScreenshot({ question: "这个套餐多少钱？", hover: { x: 100, y: 100, tag: "div", text: "专业版 $19/月" } }), false);

assert.equal(normalizeCursorRef("@40"), "40");
assert.equal(normalizeCursorRef("54"), "54");
assert.equal(normalizeCursorRef("[ref=12]"), "12");
assert.equal(normalizeCursorRef("loc=css:.btn"), null);

const valid = new Set(["38", "41", "50"]);
const good = sanitizeCursorAnswer({ reply: "已圈出开通按钮。", ref: "@50", label: "开通企业版", validRefs: valid });
assert.deepEqual(good, { reply: "已圈出开通按钮。", ref: "50", label: "开通企业版" });

const bad = sanitizeCursorAnswer({ reply: "错误码是 E_TIMEOUT_GW，已在页面上圈出。", ref: "37", label: "编造项", validRefs: valid });
assert.equal(bad.ref, null);
assert.equal(bad.label, null);
assert.equal(bad.reply.includes("圈出"), false, `must strip false pointing claim: ${bad.reply}`);

const fills = sanitizeCursorFills(
  [
    { fieldId: "f1", value: "周六 19:00" },
    { fieldId: "f1", value: "重复覆盖" },
    { fieldId: "unknown", value: "越界字段" },
    { fieldId: "f2", value: 6 },
  ],
  new Set(["f1", "f2"]),
);
assert.deepEqual(fills, [
  { fieldId: "f1", value: "周六 19:00" },
  { fieldId: "f2", value: "6" },
]);
