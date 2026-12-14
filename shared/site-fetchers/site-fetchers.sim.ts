import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SITE_FETCH_TIMEOUT_MS,
  csvToMarkdownTable,
  defaultSiteFetchers,
  devErrorsFetcher,
  feishuFetcher,
  githubFetcher,
  googleDocsFetcher,
  htmlToCleanText,
  isAllowedSiteFetchTarget,
  notionFetcher,
  runSiteFetchers,
  yuqueFetcher,
  type SiteFetchRequest,
  type SiteFetchResponse,
  type SiteFetcher,
  type SitePageProbe,
} from "./index.js";

function okResponse(url: string, text: string, contentType = "text/plain; charset=utf-8"): SiteFetchResponse {
  return { ok: true, status: 200, url, contentType, text };
}

function createFakeClock() {
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; ms: number; cleared: boolean }>();
  return {
    timers,
    setTimer(fn: () => void, ms: number) {
      const id = nextId++;
      timers.set(id, { fn, ms, cleared: false });
      return id;
    },
    clearTimer(handle: unknown) {
      const entry = timers.get(Number(handle));
      if (entry) entry.cleared = true;
    },
    fireAll() {
      for (const entry of timers.values()) {
        if (!entry.cleared) entry.fn();
      }
    },
  };
}

test("positive and negative URL matching across all 5 site fetcher groups", () => {
  assert.equal(googleDocsFetcher.match(new URL("https://docs.google.com/document/d/1abc_XYZ-9/edit")), true);
  assert.equal(googleDocsFetcher.match(new URL("https://docs.google.com/u/1/spreadsheets/d/1sheetId/edit#gid=42")), true);
  assert.equal(googleDocsFetcher.match(new URL("https://docs.google.com/presentation/d/1slideId/edit")), true);
  assert.equal(googleDocsFetcher.match(new URL("https://docs.google.com/")), false);
  assert.equal(googleDocsFetcher.match(new URL("https://drive.google.com/file/d/1abc/view")), false);

  assert.equal(feishuFetcher.match(new URL("https://acme.feishu.cn/docx/doxcn12345")), true);
  assert.equal(feishuFetcher.match(new URL("https://acme.feishu.cn/wiki/wikcn12345")), true);
  assert.equal(feishuFetcher.match(new URL("https://team.larksuite.com/sheets/sht123")), true);
  assert.equal(feishuFetcher.match(new URL("https://team.larksuite.com/docs/doccn999")), true);
  assert.equal(feishuFetcher.match(new URL("https://open.feishu.cn/document/home/index")), false);
  assert.equal(feishuFetcher.match(new URL("https://notfeishu.cn/docx/doxcn12345")), false);

  assert.equal(notionFetcher.match(new URL("https://www.notion.so/team/Roadmap-0123456789abcdef0123456789abcdef")), true);
  assert.equal(notionFetcher.match(new URL("https://acme.notion.site/0123456789abcdef0123456789abcdef")), true);
  assert.equal(notionFetcher.match(new URL("https://notion.so/workspace?p=0123456789abcdef0123456789abcdef")), true);
  assert.equal(notionFetcher.match(new URL("https://www.notion.so/pricing")), false);
  assert.equal(notionFetcher.match(new URL("https://www.notion.so/login")), false);

  assert.equal(yuqueFetcher.match(new URL("https://www.yuque.com/alice/handbook/intro")), true);
  assert.equal(yuqueFetcher.match(new URL("https://corp.yuque.com/eng/rfc/design-v2")), true);
  assert.equal(yuqueFetcher.match(new URL("https://www.yuque.com/dashboard/notes/1")), false);
  assert.equal(yuqueFetcher.match(new URL("https://www.yuque.com/alice/handbook")), false);

  assert.equal(githubFetcher.match(new URL("https://github.com/org/repo/blob/main/src/index.ts")), true);
  assert.equal(githubFetcher.match(new URL("https://github.com/org/repo/pull/42/files")), true);
  assert.equal(githubFetcher.match(new URL("https://github.com/org/repo/pull/42/changes")), true);
  assert.equal(githubFetcher.match(new URL("https://github.com/org/repo/issues/946")), true);
  assert.equal(githubFetcher.match(new URL("https://github.com/org/repo/pull/42")), true);
  assert.equal(githubFetcher.match(new URL("https://github.com/org/repo")), false);
  assert.equal(githubFetcher.match(new URL("https://github.com/org/repo/issues")), false);
  assert.equal(githubFetcher.match(new URL("https://github.com/settings/profile")), false);

  assert.equal(devErrorsFetcher.match(new URL("http://localhost:3000/app")), true);
  assert.equal(devErrorsFetcher.match(new URL("http://127.0.0.1:5173/")), true);
  assert.equal(devErrorsFetcher.match(new URL("http://[::1]:8080/")), true);
  assert.equal(devErrorsFetcher.match(new URL("http://web.localhost:4000/")), true);
  assert.equal(devErrorsFetcher.match(new URL("https://example.com/")), false);
  assert.equal(devErrorsFetcher.match(new URL("https://localhost.example.com/")), false);
});

test("htmlToCleanText and csvToMarkdownTable handle noisy HTML, entities, and RFC 4180 CSV", () => {
  const html = [
    "<!doctype html><html><head><title>Doc Title</title><style>.x{color:red}</style></head><body>",
    "<nav>Nav Link</nav><header>Top Banner</header><script>alert(1)</script><svg><text>SVG</text></svg>",
    "<template><p>Hidden template</p></template><noscript>Enable JS</noscript>",
    "<h1>Main Heading</h1><p>Hello &amp;lt;world&amp;gt; &#65;&#x42; &mdash;&nbsp;ok</p>",
    "<ul><li>First item</li><li>Second item</li></ul>",
    "<table><tr><th>Name</th><th>Note</th></tr><tr><td>Alpha</td><td>1 &amp; 2</td></tr></table>",
    "<footer>Copyright Footer</footer></body></html>",
  ].join("");

  const cleaned = htmlToCleanText(html);
  assert.ok(cleaned.includes("# Main Heading"));
  assert.ok(cleaned.includes("Hello &lt;world&gt; AB \u2014 ok"));
  assert.ok(cleaned.includes("- First item"));
  assert.ok(cleaned.includes("- Second item"));
  assert.ok(cleaned.includes("| Name | Note |"));
  assert.ok(cleaned.includes("| --- | --- |"));
  assert.ok(cleaned.includes("| Alpha | 1 & 2 |"));
  assert.equal(cleaned.includes("Nav Link"), false);
  assert.equal(cleaned.includes("Top Banner"), false);
  assert.equal(cleaned.includes("Copyright Footer"), false);
  assert.equal(cleaned.includes("alert(1)"), false);
  assert.equal(cleaned.includes("Hidden template"), false);
  assert.equal(cleaned.includes("Doc Title"), false);

  const csv = '\uFEFFName,Description,Amount\r\n"Acme, Inc.","Line 1\n""Quoted"" Line 2",100\r\n   ,  ,  \r\nBeta,Simple,200\r\n';
  const mdTable = csvToMarkdownTable(csv);
  assert.equal(
    mdTable,
    [
      "| Name | Description | Amount |",
      "| --- | --- | --- |",
      '| Acme, Inc. | Line 1 "Quoted" Line 2 | 100 |',
      "| Beta | Simple | 200 |",
    ].join("\n"),
  );
  assert.equal(csvToMarkdownTable(csv, 2).split("\n").length, 3);
});

test("Google Docs mobilebasic, txt fallback, login rejection, Sheets CSV with gid, and Slides htmlpresent", async () => {
  const seenUrls: string[] = [];
  const docResult = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://docs.google.com/document/d/doc123/edit",
    title: "Tab Title",
    max: 10_000,
    fetchSameSession: async req => {
      seenUrls.push(req.url);
      return okResponse(
        req.url,
        "<html><head><title>Q4 Plan - Google Docs</title></head><body><h1>Q4 Plan</h1><p>Ship site fetchers.</p></body></html>",
        "text/html",
      );
    },
    readPageProbe: async () => null,
  });
  assert.ok(docResult);
  assert.equal(docResult.fetcherId, "google-docs");
  assert.equal(docResult.title, "Q4 Plan");
  assert.ok(docResult.text.includes("# Q4 Plan"));
  assert.ok(docResult.text.includes("Ship site fetchers."));
  assert.equal(seenUrls[0], "https://docs.google.com/document/d/doc123/mobilebasic");

  const fallbackUrls: string[] = [];
  const txtFallback = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://docs.google.com/u/2/document/d/doc456/edit",
    title: "Fallback Doc",
    max: 10_000,
    fetchSameSession: async req => {
      fallbackUrls.push(req.url);
      if (req.url.endsWith("/mobilebasic")) return null;
      return okResponse(req.url, "\uFEFFPlain text export body.", "text/plain");
    },
    readPageProbe: async () => null,
  });
  assert.ok(txtFallback);
  assert.equal(txtFallback.text, "Plain text export body.");
  assert.deepEqual(fallbackUrls, [
    "https://docs.google.com/u/2/document/d/doc456/mobilebasic",
    "https://docs.google.com/u/2/document/d/doc456/export?format=txt",
  ]);

  const loginRejected = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://docs.google.com/document/d/privateDoc/edit",
    title: "Private",
    max: 10_000,
    fetchSameSession: async req => {
      if (req.url.endsWith("/mobilebasic")) {
        return okResponse(
          "https://accounts.google.com/v3/signin/identifier",
          "<html><head><title>Sign in - Google Accounts</title></head><body>Sign in</body></html>",
          "text/html",
        );
      }
      return okResponse(
        req.url,
        '<html><head><title>Google Accounts</title></head><body><form id="gaia_loginform"></form></body></html>',
        "text/html",
      );
    },
    readPageProbe: async () => null,
  });
  assert.equal(loginRejected, null);

  let sheetReqUrl = "";
  const sheetResult = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://docs.google.com/spreadsheets/d/sheet789/edit#gid=998877",
    title: "Budget",
    max: 10_000,
    fetchSameSession: async req => {
      sheetReqUrl = req.url;
      return okResponse(req.url, 'Item,Owner,Cost\n"Server, EU",Alice,1200\nCDN,Bob,300', "text/csv");
    },
    readPageProbe: async () => null,
  });
  assert.ok(sheetResult);
  assert.equal(sheetReqUrl, "https://docs.google.com/spreadsheets/d/sheet789/export?format=csv&gid=998877");
  assert.ok(sheetResult.text.includes("| Server, EU | Alice | 1200 |"));

  let slidesReqUrl = "";
  const slidesResult = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://docs.google.com/presentation/d/deck42/edit",
    title: "Demo Deck",
    max: 10_000,
    fetchSameSession: async req => {
      slidesReqUrl = req.url;
      return okResponse(
        req.url,
        "<html><head><title>Launch Deck - Google Slides</title></head><body><h2>Slide 1</h2><p>Fast page reading</p></body></html>",
        "text/html",
      );
    },
    readPageProbe: async () => null,
  });
  assert.ok(slidesResult);
  assert.equal(slidesReqUrl, "https://docs.google.com/presentation/d/deck42/htmlpresent");
  assert.equal(slidesResult.title, "Launch Deck");
  assert.ok(slidesResult.text.includes("## Slide 1"));
  assert.ok(slidesResult.text.includes("Fast page reading"));
});

test("Feishu block-map tree assembly via probe and client_vars API fallback", async () => {
  const sampleBlockMap = {
    page1: {
      id: "page1",
      data: {
        type: "page",
        text: { initialAttributedTexts: { text: { "0": "Feishu Design Spec" } } },
        children: ["h1", "p1", "b1", "o1", "o2", "t1", "c1", "q1", "tbl1"],
      },
    },
    h1: { id: "h1", data: { type: "heading2", text: { elements: [{ text_run: { content: "Overview" } }] }, children: [] } },
    p1: { id: "p1", data: { type: "text", text: { elements: [{ text_run: { content: "Read-only extraction." } }] }, children: [] } },
    b1: { id: "b1", data: { type: "bullet", text: { elements: [{ text_run: { content: "Fast path" } }] }, children: [] } },
    o1: { id: "o1", data: { type: "ordered", text: { elements: [{ text_run: { content: "Step one" } }] }, children: [] } },
    o2: { id: "o2", data: { type: "ordered", text: { elements: [{ text_run: { content: "Step two" } }] }, children: [] } },
    t1: { id: "t1", data: { type: "todo", done: true, text: { elements: [{ text_run: { content: "Ship tests" } }] }, children: [] } },
    c1: { id: "c1", data: { type: "code", language: "ts", text: { initialAttributedTexts: { text: { "0": "const ok = true;" } } }, children: [] } },
    q1: { id: "q1", data: { type: "callout", text: { elements: [{ text_run: { content: "Zero DOM mutation" } }] }, children: [] } },
    tbl1: {
      id: "tbl1",
      data: {
        type: "table",
        rows_id: ["r1", "r2"],
        columns_id: ["k1", "k2"],
        cell_set: {
          r1k1: { block_id: "cell1" },
          r1k2: { block_id: "cell2" },
          r2k1: { block_id: "cell3" },
          r2k2: { block_id: "cell4" },
        },
        children: ["cell1", "cell2", "cell3", "cell4"],
      },
    },
    cell1: { id: "cell1", data: { type: "table_cell", children: ["cell1t"] } },
    cell1t: { id: "cell1t", data: { type: "text", text: { elements: [{ text_run: { content: "Metric" } }] }, children: [] } },
    cell2: { id: "cell2", data: { type: "table_cell", children: ["cell2t"] } },
    cell2t: { id: "cell2t", data: { type: "text", text: { elements: [{ text_run: { content: "Target" } }] }, children: [] } },
    cell3: { id: "cell3", data: { type: "table_cell", children: ["cell3t"] } },
    cell3t: { id: "cell3t", data: { type: "text", text: { elements: [{ text_run: { content: "Timeout" } }] }, children: [] } },
    cell4: { id: "cell4", data: { type: "table_cell", children: ["cell4t"] } },
    cell4t: { id: "cell4t", data: { type: "text", text: { elements: [{ text_run: { content: "1800ms" } }] }, children: [] } },
  };

  let fetchedApi = false;
  const fromProbe = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://team.feishu.cn/docx/doxcnABC123",
    title: "Feishu",
    max: 10_000,
    fetchSameSession: async () => {
      fetchedApi = true;
      return null;
    },
    readPageProbe: async <T,>(probe: SitePageProbe): Promise<T | null> => {
      assert.equal(probe.kind, "feishu-state");
      return { block_map: sampleBlockMap } as T;
    },
  });
  assert.ok(fromProbe);
  assert.equal(fetchedApi, false);
  assert.equal(fromProbe.title, "Feishu Design Spec");
  assert.ok(fromProbe.text.includes("## Overview"));
  assert.ok(fromProbe.text.includes("- Fast path"));
  assert.ok(fromProbe.text.includes("1. Step one"));
  assert.ok(fromProbe.text.includes("2. Step two"));
  assert.ok(fromProbe.text.includes("- [x] Ship tests"));
  assert.ok(fromProbe.text.includes("```ts\nconst ok = true;\n```"));
  assert.ok(fromProbe.text.includes("> Zero DOM mutation"));
  assert.ok(fromProbe.text.includes("| Metric | Target |"));
  assert.ok(fromProbe.text.includes("| Timeout | 1800ms |"));

  let apiUrl = "";
  const fromApi = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://team.larksuite.com/docx/doxcnXYZ999",
    title: "Lark Doc",
    max: 10_000,
    fetchSameSession: async req => {
      apiUrl = req.url;
      return okResponse(req.url, JSON.stringify({ code: 0, data: { block_map: sampleBlockMap } }), "application/json");
    },
    readPageProbe: async () => null,
  });
  assert.ok(fromApi);
  assert.equal(apiUrl, "https://team.larksuite.com/space/api/docx/pages/client_vars?id=doxcnXYZ999&mode=7");
  assert.ok(fromApi.text.includes("# Feishu Design Spec"));

  const authFailure = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://team.feishu.cn/docx/doxcnDenied",
    title: "Denied",
    max: 10_000,
    fetchSameSession: async req => okResponse(req.url, JSON.stringify({ code: 99991663, msg: "no permission" }), "application/json"),
    readPageProbe: async () => null,
  });
  assert.equal(authFailure, null);
});

test("Notion multi-chunk loadCachedPageChunk block-tree assembly and probe fallback", async () => {
  const pageUuid = "01234567-89ab-cdef-0123-456789abcdef";
  const requests: Array<{ chunkNumber: number; pageId: string }> = [];

  const chunk0 = {
    recordMap: {
      block: {
        [pageUuid]: {
          value: {
            id: pageUuid,
            type: "page",
            properties: { title: [["Architecture Notes"]] },
            content: ["h1", "p1", "b1", "n1", "n2", "td1", "co1", "code1", "tbl1", "p2"],
          },
        },
        h1: { value: { id: "h1", type: "sub_header", properties: { title: [["Goals"]] } } },
        p1: { value: { id: "p1", type: "text", properties: { title: [["Use "], ["loadCachedPageChunk", [["c"]]], [" safely."]] } } },
        b1: { value: { id: "b1", type: "bulleted_list", properties: { title: [["Read-only"]] } } },
        n1: { value: { id: "n1", type: "numbered_list", properties: { title: [["Fetch chunk 0"]] } } },
        n2: { value: { id: "n2", type: "numbered_list", properties: { title: [["Fetch chunk 1"]] } } },
        td1: { value: { id: "td1", type: "to_do", properties: { title: [["Verify pagination"]], checked: [["Yes"]] } } },
        co1: { value: { id: "co1", type: "callout", format: { page_icon: "!" }, properties: { title: [["Never mutate state"]] } } },
      },
    },
    cursor: { stack: [[{ table: "block", id: "code1", index: 7 }]] },
  };

  const chunk1 = {
    recordMap: {
      block: {
        code1: { value: { id: "code1", type: "code", properties: { title: [["return 42;"]], language: [["TypeScript"]] } } },
        tbl1: {
          value: {
            id: "tbl1",
            type: "table",
            format: { table_block_column_order: ["cA", "cB"] },
            content: ["row1", "row2"],
          },
        },
        row1: { value: { id: "row1", type: "table_row", properties: { cA: [["Key"]], cB: [["Value"]] } } },
        row2: { value: { id: "row2", type: "table_row", properties: { cA: [["Mode"]], cB: [["ReadOnly"]] } } },
        p2: { value: { id: "p2", type: "text", properties: { title: [["Chunk two conclusion."]] } } },
      },
    },
    cursor: { stack: [] },
  };

  const result = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://www.notion.so/acme/Architecture-Notes-0123456789abcdef0123456789abcdef",
    title: "Notion Tab",
    max: 10_000,
    fetchSameSession: async req => {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "https://www.notion.so/api/v3/loadCachedPageChunk");
      const body = JSON.parse(req.body ?? "{}") as { chunkNumber: number; pageId: string };
      requests.push({ chunkNumber: body.chunkNumber, pageId: body.pageId });
      return okResponse(req.url, JSON.stringify(body.chunkNumber === 0 ? chunk0 : chunk1), "application/json");
    },
    readPageProbe: async () => null,
  });

  assert.ok(result);
  assert.equal(result.fetcherId, "notion");
  assert.equal(result.title, "Architecture Notes");
  assert.deepEqual(requests, [
    { chunkNumber: 0, pageId: pageUuid },
    { chunkNumber: 1, pageId: pageUuid },
  ]);
  assert.ok(result.text.includes("## Goals"));
  assert.ok(result.text.includes("Use `loadCachedPageChunk` safely."));
  assert.ok(result.text.includes("- Read-only"));
  assert.ok(result.text.includes("1. Fetch chunk 0"));
  assert.ok(result.text.includes("2. Fetch chunk 1"));
  assert.ok(result.text.includes("- [x] Verify pagination"));
  assert.ok(result.text.includes("> ! Never mutate state"));
  assert.ok(result.text.includes("```typescript\nreturn 42;\n```"));
  assert.ok(result.text.includes("| Key | Value |"));
  assert.ok(result.text.includes("| Mode | ReadOnly |"));
  assert.ok(result.text.includes("Chunk two conclusion."));

  const fallback = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://acme.notion.site/0123456789abcdef0123456789abcdef",
    title: "Fallback Notion",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(probe: SitePageProbe): Promise<T | null> => {
      assert.equal(probe.kind, "notion-state");
      return {
        recordMap: {
          block: {
            [pageUuid]: { value: { id: pageUuid, type: "page", properties: { title: [["Hydrated Page"]] }, content: ["b0"] } },
            b0: { value: { id: "b0", type: "text", properties: { title: [["From probe state."]] } } },
          },
        },
      } as T;
    },
  });
  assert.ok(fallback);
  assert.ok(fallback.text.includes("From probe state."));
});

test("Yuque appData Lake HTML probe and /api/docs/ Markdown fallback", async () => {
  const fromProbe = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://www.yuque.com/team/docs/getting-started",
    title: "Yuque Tab",
    max: 10_000,
    fetchSameSession: async () => {
      throw new Error("should not hit network when probe succeeds");
    },
    readPageProbe: async <T,>(probe: SitePageProbe): Promise<T | null> => {
      assert.equal(probe.kind, "yuque-state");
      return {
        doc: {
          title: "Getting Started",
          content: "<h2>Install</h2><p>Run <code>npm install</code> &amp; build.</p>",
        },
      } as T;
    },
  });
  assert.ok(fromProbe);
  assert.equal(fromProbe.fetcherId, "yuque");
  assert.equal(fromProbe.title, "Getting Started");
  assert.ok(fromProbe.text.includes("# Getting Started"));
  assert.ok(fromProbe.text.includes("## Install"));
  assert.ok(fromProbe.text.includes("Run npm install & build."));

  let fetchedUrl = "";
  const fromApi = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://corp.yuque.com/eng/wiki/api-guide",
    title: "API Guide",
    max: 10_000,
    fetchSameSession: async req => {
      fetchedUrl = req.url;
      return okResponse(
        req.url,
        JSON.stringify({ data: { title: "API Guide", body: "## Endpoints\n\n- GET /health" } }),
        "application/json",
      );
    },
    readPageProbe: async <T,>(): Promise<T | null> => ({ bookId: 55123 } as T),
  });
  assert.ok(fromApi);
  assert.equal(fetchedUrl, "https://corp.yuque.com/api/docs/api-guide?book_id=55123");
  assert.ok(fromApi.text.includes("## Endpoints"));
  assert.ok(fromApi.text.includes("- GET /health"));
});

test("GitHub Blob rawLines and /raw/ fallback, Issue + comments, and PR .diff", async () => {
  const blobFromProbe = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://github.com/org/repo/blob/main/src/app.ts",
    title: "app.ts",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(probe: SitePageProbe): Promise<T | null> => {
      assert.equal(probe.kind, "github-embedded");
      return { payload: { blob: { rawLines: ["export const version = 1;", "export function run() { return version; }"] } } } as T;
    },
  });
  assert.ok(blobFromProbe);
  assert.equal(blobFromProbe.text, "export const version = 1;\nexport function run() { return version; }");

  let rawReq: SiteFetchRequest | null = null;
  const blobFromRaw = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://github.com/org/repo/blob/main/README.md",
    title: "README.md",
    max: 10_000,
    fetchSameSession: async req => {
      rawReq = req;
      return okResponse(req.url, "# Project\n\nFull raw markdown.");
    },
    readPageProbe: async () => null,
  });
  assert.ok(blobFromRaw);
  assert.equal(rawReq!.url, "https://github.com/org/repo/raw/main/README.md");
  assert.deepEqual(rawReq!.allowHosts, ["raw.githubusercontent.com"]);
  assert.ok(blobFromRaw.text.includes("Full raw markdown."));

  const issueResult = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://github.com/org/repo/issues/946",
    title: "Issue #946",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(): Promise<T | null> => ({
      payload: {
        issue: {
          title: "Add site fetchers layer",
          state: "OPEN",
          author: { login: "alice" },
          body: "Extract high-frequency sites cleanly without DOM scraping.",
          comments: [
            { author: { login: "bob" }, createdAt: "2026-12-10", body: "Make sure localhost falls back when no overlay exists." },
          ],
        },
      },
    } as T),
  });
  assert.ok(issueResult);
  assert.equal(issueResult.title, "Add site fetchers layer");
  assert.ok(issueResult.text.includes("# Add site fetchers layer (#946)"));
  assert.ok(issueResult.text.includes("State: OPEN | Author: @alice"));
  assert.ok(issueResult.text.includes("Extract high-frequency sites cleanly"));
  assert.ok(issueResult.text.includes("### @bob (2026-12-10)"));
  assert.ok(issueResult.text.includes("Make sure localhost falls back"));

  let diffReq: SiteFetchRequest | null = null;
  const diffResult = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://github.com/org/repo/pull/88/files",
    title: "PR #88",
    max: 10_000,
    fetchSameSession: async req => {
      diffReq = req;
      return okResponse(req.url, "diff --git a/a.ts b/a.ts\n+export const ok = true;\n", "text/plain");
    },
    readPageProbe: async () => null,
  });
  assert.ok(diffResult);
  assert.equal(diffReq!.url, "https://github.com/org/repo/pull/88.diff");
  assert.deepEqual(diffReq!.allowHosts, ["patch-diff.githubusercontent.com"]);
  assert.ok(diffResult.text.includes("+export const ok = true;"));
});

test("Dev Errors formats Next.js and Vite overlays and returns null on normal localhost pages", async () => {
  const nextjsResult = await runSiteFetchers(defaultSiteFetchers, {
    url: "http://localhost:3000/dashboard",
    title: "Dashboard",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(probe: SitePageProbe): Promise<T | null> => {
      assert.equal(probe.kind, "shadow-errors");
      return {
        overlays: [
          {
            framework: "Next.js",
            hostTag: "nextjs-portal",
            title: "Unhandled Runtime Error",
            message: "TypeError: Cannot read properties of undefined (reading 'items')",
            file: "app/dashboard/page.tsx (42:17)",
            codeFrame: "42 |   return data.items.map(...);",
            stack: "at DashboardPage (app/dashboard/page.tsx:42:17)",
          },
        ],
        pageExcerpt: "Dashboard shell loading",
      } as T;
    },
  });
  assert.ok(nextjsResult);
  assert.equal(nextjsResult.fetcherId, "dev-errors");
  assert.ok(nextjsResult.text.includes("# Dev Error Overlay (Next.js)"));
  assert.ok(nextjsResult.text.includes("TypeError: Cannot read properties of undefined"));
  assert.ok(nextjsResult.text.includes("File: app/dashboard/page.tsx (42:17)"));
  assert.ok(nextjsResult.text.includes("at DashboardPage (app/dashboard/page.tsx:42:17)"));
  assert.ok(nextjsResult.text.includes("Dashboard shell loading"));

  const viteResult = await runSiteFetchers(defaultSiteFetchers, {
    url: "http://127.0.0.1:5173/",
    title: "Vite App",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(): Promise<T | null> => ({
      overlays: [
        {
          framework: "Vite",
          hostTag: "vite-error-overlay",
          title: "[plugin:vite:esbuild]",
          message: "Unexpected token near line 18",
          file: "/src/main.tsx:18:5",
          stack: "at failureErrorWithLog (node_modules/esbuild/lib/main.js:1472:15)",
        },
      ],
    } as T),
  });
  assert.ok(viteResult);
  assert.ok(viteResult.text.includes("# Dev Error Overlay (Vite)"));
  assert.ok(viteResult.text.includes("Unexpected token near line 18"));
  assert.ok(viteResult.text.includes("node_modules/esbuild/lib/main.js:1472:15"));

  const normalLocalhost = await runSiteFetchers(defaultSiteFetchers, {
    url: "http://127.0.0.1:5173/healthy",
    title: "Healthy Local Page",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(): Promise<T | null> => ({ overlays: [], pageExcerpt: "Normal content" } as T),
  });
  assert.equal(normalLocalhost, null);
});

test("Registry enforces max truncation, totalChars, fake-clock timeout abort, and silent error fallback", async () => {
  const longText = "A".repeat(250);
  const truncated = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://github.com/org/repo/blob/main/big.txt",
    title: "big.txt",
    max: 80,
    fetchSameSession: async req => okResponse(req.url, longText),
    readPageProbe: async () => null,
  });
  assert.ok(truncated);
  assert.equal(truncated.text.length, 80);
  assert.equal(truncated.totalChars, 250);
  assert.ok(truncated.totalChars >= truncated.text.length);

  const clock = createFakeClock();
  let seenSignal: AbortSignal | null = null;
  const hangingFetcher: SiteFetcher = {
    id: "slow-test",
    match: () => true,
    fetch: ctx => {
      seenSignal = ctx.signal;
      return new Promise(() => {});
    },
  };
  const pending = runSiteFetchers(
    [hangingFetcher],
    {
      url: "https://example.com/slow",
      title: "Slow",
      max: 1000,
      fetchSameSession: async () => null,
      readPageProbe: async () => null,
    },
    { setTimer: clock.setTimer, clearTimer: clock.clearTimer },
  );
  assert.equal(clock.timers.size, 1);
  assert.equal(clock.timers.get(1)!.ms, DEFAULT_SITE_FETCH_TIMEOUT_MS);
  clock.fireAll();
  const timedOut = await pending;
  assert.equal(timedOut, null);
  assert.equal(seenSignal!.aborted, true);
  assert.equal(clock.timers.get(1)!.cleared, true);

  for (const status of [401, 403, 500]) {
    const failed = await runSiteFetchers(defaultSiteFetchers, {
      url: "https://docs.google.com/document/d/errDoc/edit",
      title: "Err",
      max: 1000,
      fetchSameSession: async req => ({ ok: false, status, url: req.url, contentType: "text/html", text: "error" }),
      readPageProbe: async () => null,
    });
    assert.equal(failed, null);
  }

  const malformed = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://team.feishu.cn/docx/badJson",
    title: "Bad JSON",
    max: 1000,
    fetchSameSession: async req => okResponse(req.url, "{not valid json", "application/json"),
    readPageProbe: async () => null,
  });
  assert.equal(malformed, null);

  const throwingFetcher: SiteFetcher = {
    id: "boom",
    match: () => true,
    fetch: async () => {
      throw new Error("unexpected crash");
    },
  };
  const recovered = await runSiteFetchers([throwingFetcher], {
    url: "https://example.com/boom",
    title: "Boom",
    max: 1000,
    fetchSameSession: async () => null,
    readPageProbe: async () => null,
  });
  assert.equal(recovered, null);

  const nonHttpClock = createFakeClock();
  const nonHttp = await runSiteFetchers(
    defaultSiteFetchers,
    {
      url: "chrome://extensions",
      title: "Extensions",
      max: 1000,
      fetchSameSession: async () => null,
      readPageProbe: async () => null,
    },
    { setTimer: nonHttpClock.setTimer, clearTimer: nonHttpClock.clearTimer },
  );
  assert.equal(nonHttp, null);
  assert.equal(nonHttpClock.timers.size, 0);

  const fastClock = createFakeClock();
  const fastResult = await runSiteFetchers(
    defaultSiteFetchers,
    {
      url: "https://github.com/org/repo/blob/main/ok.ts",
      title: "ok.ts",
      max: 1000,
      fetchSameSession: async () => null,
      readPageProbe: async <T,>(): Promise<T | null> => ({ blobRawLines: ["const x = 1;"] } as T),
    },
    { setTimer: fastClock.setTimer, clearTimer: fastClock.clearTimer },
  );
  assert.ok(fastResult);
  assert.equal(fastClock.timers.get(1)!.cleared, true);
});

test("Additional fallback paths: Sheets htmlview, Feishu wiki docxToken, GitHub preloadedQueries, and Yuque Markdown probe", async () => {
  const sheetFallback = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://docs.google.com/spreadsheets/d/sheetFallback/edit?gid=7",
    title: "Sheet",
    max: 10_000,
    fetchSameSession: async req => {
      if (req.url.includes("format=csv")) return null;
      return okResponse(req.url, "<html><body><table><tr><th>Col</th></tr><tr><td>Val</td></tr></table></body></html>", "text/html");
    },
    readPageProbe: async () => null,
  });
  assert.ok(sheetFallback);
  assert.ok(sheetFallback.text.includes("| Col |"));
  assert.ok(sheetFallback.text.includes("| Val |"));

  let wikiApiUrl = "";
  const wikiDoc = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://team.feishu.cn/wiki/wikcn123",
    title: "Wiki",
    max: 10_000,
    fetchSameSession: async req => {
      wikiApiUrl = req.url;
      return okResponse(
        req.url,
        JSON.stringify({
          code: 0,
          data: {
            block_map: {
              root: { id: "root", data: { type: "page", text: { content: "Wiki Spec" }, children: ["tbl"] } },
              tbl: { id: "tbl", data: { type: "table", property: { column_size: 2 }, children: ["c1", "c2", "c3", "c4"] } },
              c1: { id: "c1", data: { type: "table_cell", text: { content: "A" }, children: [] } },
              c2: { id: "c2", data: { type: "table_cell", text: { content: "B" }, children: [] } },
              c3: { id: "c3", data: { type: "table_cell", text: { content: "1" }, children: [] } },
              c4: { id: "c4", data: { type: "table_cell", text: { content: "2" }, children: [] } },
            },
          },
        }),
        "application/json",
      );
    },
    readPageProbe: async <T,>(): Promise<T | null> => ({ docxToken: "doxcnResolved" } as T),
  });
  assert.ok(wikiDoc);
  assert.equal(wikiApiUrl, "https://team.feishu.cn/space/api/docx/pages/client_vars?id=doxcnResolved&mode=7");
  assert.ok(wikiDoc.text.includes("| A | B |"));
  assert.ok(wikiDoc.text.includes("| 1 | 2 |"));

  const preloadedIssue = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://github.com/org/repo/pull/55",
    title: "PR 55",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(): Promise<T | null> => ({
      embeddedPayloads: [
        {
          payload: {
            preloadedQueries: [
              {
                result: {
                  data: {
                    repository: {
                      pullRequest: {
                        title: "Refactor fetchers",
                        state: "MERGED",
                        author: { login: "carol" },
                        body: "Clean PR body.",
                        comments: { nodes: [{ author: { login: "dave" }, body: "LGTM" }] },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      ],
    } as T),
  });
  assert.ok(preloadedIssue);
  assert.ok(preloadedIssue.text.includes("# Refactor fetchers (#55)"));
  assert.ok(preloadedIssue.text.includes("LGTM"));

  const yuqueMdProbe = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://www.yuque.com/org/kb/runbook",
    title: "Runbook",
    max: 10_000,
    fetchSameSession: async () => null,
    readPageProbe: async <T,>(): Promise<T | null> => ({ title: "Runbook", body: "1. Check logs\n2. Restart worker" } as T),
  });
  assert.ok(yuqueMdProbe);
  assert.ok(yuqueMdProbe.text.includes("# Runbook"));
  assert.ok(yuqueMdProbe.text.includes("1. Check logs"));
});

test("Review regressions: pre indentation, pipe entity in tables, Notion toggle headings, allowHosts suffix, and partial truncation", async () => {
  const html = [
    "<pre>function demo() {\n    return 1 &lt; 2;\n}</pre>",
    "<table><tr><th>Key</th><th>Expr</th></tr><tr><td>Pipe</td><td>a &#124; b &amp;lt; c</td></tr></table>",
  ].join("");
  const cleaned = htmlToCleanText(html);
  assert.ok(cleaned.includes("    return 1 < 2;"), "pre indentation and single-pass entity decode must be preserved");
  assert.ok(cleaned.includes("| Pipe | a \\| b &lt; c |"), "pipe entity in table cell must be escaped without double decoding");

  const docsPage = new URL("https://docs.google.com/spreadsheets/d/abc/edit");
  assert.equal(
    isAllowedSiteFetchTarget(new URL("https://doc-0c-8g-docs.googleusercontent.com/docs/securesc/export"), docsPage, [".googleusercontent.com"]),
    true,
  );
  assert.equal(
    isAllowedSiteFetchTarget(new URL("https://evilgoogleusercontent.com/export"), docsPage, [".googleusercontent.com"]),
    false,
  );
  assert.equal(
    isAllowedSiteFetchTarget(new URL("http://doc-0c-8g-docs.googleusercontent.com/export"), docsPage, [".googleusercontent.com"]),
    false,
  );
  assert.equal(
    isAllowedSiteFetchTarget(new URL("https://127.0.0.1/export"), docsPage, ["127.0.0.1"]),
    false,
  );

  let exportAllowHosts: readonly string[] | undefined;
  const truncatedSheet = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://docs.google.com/spreadsheets/d/sheetCap/edit",
    title: "Huge Sheet",
    max: 50_000,
    fetchSameSession: async req => {
      exportAllowHosts = req.allowHosts;
      return { ok: true, status: 200, url: req.url, contentType: "text/csv", text: "A,B\n1,2\n3,4", truncated: true };
    },
    readPageProbe: async () => null,
  });
  assert.ok(truncatedSheet);
  assert.deepEqual(exportAllowHosts, [".googleusercontent.com"]);
  assert.ok(truncatedSheet.totalChars > truncatedSheet.text.length, "truncated HTTP fetch must report totalChars > text.length");

  const togglePageId = "11111111-2222-3333-4444-555555555555";
  const toggleNotion = await runSiteFetchers(defaultSiteFetchers, {
    url: "https://www.notion.so/team/Toggle-11111111222233334444555555555555",
    title: "Toggle Spec",
    max: 50_000,
    fetchSameSession: async req => ({
      ok: true,
      status: 200,
      url: req.url,
      contentType: "application/json",
      text: JSON.stringify({
        recordMap: {
          block: {
            [togglePageId]: { value: { id: togglePageId, type: "page", properties: { title: [["Toggle Spec"]] }, content: ["th1"] } },
            th1: { value: { id: "th1", type: "sub_header", properties: { title: [["Hidden Section"]] }, format: { toggleable: true }, content: ["p_inner"] } },
            p_inner: { value: { id: "p_inner", type: "text", properties: { title: [["Nested toggle heading content."]] } } },
          },
        },
        cursor: { stack: [["more-chunks"]] },
      }),
    }),
    readPageProbe: async () => null,
  });
  assert.ok(toggleNotion);
  assert.ok(toggleNotion.text.includes("## Hidden Section"));
  assert.ok(toggleNotion.text.includes("Nested toggle heading content."), "Notion toggle heading children must not be dropped");
  assert.ok(toggleNotion.totalChars > toggleNotion.text.length, "chunk-capped Notion page must report partial totalChars");
});
