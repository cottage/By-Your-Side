export function probeShadowErrors(): {
  overlays: Array<{
    framework: string;
    hostTag: string;
    title?: string;
    message?: string;
    file?: string;
    codeFrame?: string;
    stack?: string;
    rawText?: string;
  }>;
  pageExcerpt?: string;
} | null {
  try {
    const KNOWN_FRAMEWORKS: Record<string, string> = {
      "nextjs-portal": "Next.js",
      "vite-error-overlay": "Vite",
      "webpack-dev-server-client-overlay": "Webpack",
      "nuxt-error-overlay": "Nuxt",
    };
    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "TEMPLATE"]);
    const BLOCK_TAGS = new Set(["DIV", "P", "H1", "H2", "H3", "H4", "H5", "H6", "PRE", "LI", "TR", "SECTION", "ARTICLE", "HEADER", "FOOTER"]);
    const ERROR_SIGNAL = /(?:error|exception|failed|uncaught|unhandled|syntaxerror|typeerror|referenceerror|at\s+\S+\s*\()/i;

    const readText = (root: Node, maxChars: number, skipHosts?: Set<Element>): string => {
      const parts: string[] = [];
      let len = 0;
      const walkText = (node: Node, depth: number): void => {
        if (depth > 20 || len >= maxChars) return;
        if (node.nodeType === Node.TEXT_NODE) {
          const t = node.textContent ?? "";
          if (t) { parts.push(t); len += t.length; }
          return;
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element;
          if (SKIP_TAGS.has(el.tagName) || skipHosts?.has(el) || el.hasAttribute("data-sideagent-overlay")) return;
          if (el.tagName === "BR") { parts.push("\n"); len += 1; return; }
          const block = BLOCK_TAGS.has(el.tagName);
          if (block) { parts.push("\n"); len += 1; }
          if (el.shadowRoot) walkText(el.shadowRoot, depth + 1);
          for (const child of el.childNodes) walkText(child, depth + 1);
          if (block) { parts.push("\n"); len += 1; }
          return;
        }
        for (const child of node.childNodes) walkText(child, depth + 1);
      };
      walkText(root, 0);
      return parts
        .join("")
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t\u00A0]+/g, " ")
        .replace(/ *\n */g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, maxChars);
    };

    const pickText = (sr: ShadowRoot, selector: string, maxChars: number): string | undefined => {
      const el = sr.querySelector(selector);
      if (!el) return undefined;
      const text = readText(el, maxChars);
      return text || undefined;
    };

    const pickAllText = (sr: ShadowRoot, selector: string, maxChars: number): string | undefined => {
      const nodes = sr.querySelectorAll(selector);
      if (!nodes.length) return undefined;
      const lines: string[] = [];
      let used = 0;
      for (const node of nodes) {
        const t = readText(node, maxChars - used);
        if (!t) continue;
        lines.push(t);
        used += t.length + 1;
        if (used >= maxChars) break;
      }
      const joined = lines.join("\n").trim();
      return joined || undefined;
    };

    const classifyOverlay = (el: Element, sr: ShadowRoot, rawText: string): string | null => {
      const tag = el.tagName.toLowerCase();
      const known = KNOWN_FRAMEWORKS[tag];
      if (tag === "nextjs-portal") {
        const hasDialog = Boolean(
          sr.querySelector("[data-nextjs-dialog],[data-nextjs-codeframe],[data-nextjs-call-stack-frame],[data-nextjs-error-message],[role=alertdialog],[role=dialog]"),
        );
        return (hasDialog && rawText.length >= 5) || (rawText.length >= 10 && ERROR_SIGNAL.test(rawText)) ? known! : null;
      }
      if (known) return rawText.length >= 5 ? known : null;
      const idClass = `${el.id ?? ""} ${typeof el.className === "string" ? el.className : ""}`.toLowerCase();
      const genericHit =
        tag.includes("error-overlay") ||
        idClass.includes("error-overlay") ||
        Boolean(sr.querySelector("[data-nextjs-dialog],.vite-error-overlay,.error-overlay"));
      if (genericHit && rawText.length >= 10) return "Dev Overlay";
      return null;
    };

    const overlays: Array<{
      framework: string;
      hostTag: string;
      title?: string;
      message?: string;
      file?: string;
      codeFrame?: string;
      stack?: string;
      rawText?: string;
    }> = [];
    const overlayHosts = new Set<Element>();
    let visited = 0;
    const MAX_VISITED = 4_000;

    const scan = (root: ParentNode, depth: number): void => {
      if (depth > 8 || visited >= MAX_VISITED || overlays.length >= 5) return;
      const stack: Element[] = [];
      for (const child of root.children) stack.push(child);
      while (stack.length && visited < MAX_VISITED && overlays.length < 5) {
        const el = stack.pop()!;
        visited += 1;
        if (SKIP_TAGS.has(el.tagName) || el.hasAttribute("data-sideagent-overlay")) continue;
        if (el.shadowRoot) {
          const sr = el.shadowRoot;
          const rawText = readText(sr, 20_000);
          const framework = classifyOverlay(el, sr, rawText);
          if (framework) {
            overlayHosts.add(el);
            const title = pickText(sr, "h1,h2,[data-nextjs-dialog-header],.plugin,.window-title,[data-nextjs-error-title]", 400);
            const message = pickText(sr, ".message-body,.message,[data-nextjs-error-message],[data-nextjs-dialog-body] p,.error-message,[data-error-message]", 2_000);
            const file = pickText(sr, ".file,.file-link,[data-nextjs-codeframe-header],.location", 400);
            const codeFrame = pickText(sr, ".frame,[data-nextjs-codeframe],pre.code-frame,code.code-frame", 4_000);
            const multiStack = pickAllText(sr, "[data-nextjs-call-stack-frame]", 6_000);
            const singleStack = multiStack ?? pickText(sr, ".stack,[data-nextjs-call-stack-container],pre.stack,pre", 6_000);
            const stackText = singleStack && singleStack !== codeFrame ? singleStack : undefined;
            overlays.push({
              framework,
              hostTag: el.tagName.toLowerCase(),
              ...(title ? { title } : {}),
              ...(message ? { message } : {}),
              ...(file ? { file } : {}),
              ...(codeFrame ? { codeFrame } : {}),
              ...(stackText ? { stack: stackText } : {}),
              ...(rawText ? { rawText } : {}),
            });
            continue;
          }
          scan(sr, depth + 1);
        }
        for (let i = el.children.length - 1; i >= 0; i--) {
          stack.push(el.children[i]!);
        }
      }
    };

    if (document.documentElement) scan(document.documentElement, 0);
    if (!overlays.length) return null;

    const pageExcerpt = document.body ? readText(document.body, 1_500, overlayHosts) : "";
    return {
      overlays,
      ...(pageExcerpt ? { pageExcerpt } : {}),
    };
  } catch {
    return null;
  }
}

export function probeGitHubEmbedded(): {
  blobRawLines?: string[];
  embeddedPayloads?: unknown[];
  title?: string;
  state?: string;
  author?: string;
  body?: string;
  comments?: Array<{ author?: string; createdAt?: string; body: string }>;
} | null {
  try {
    const MAX_SCRIPT_CHARS = 400_000;
    const embeddedPayloads: unknown[] = [];
    let blobRawLines: string[] | undefined;

    const scripts = document.querySelectorAll<HTMLScriptElement>(
      'script[data-target="react-app.embeddedData"],script[type="application/json"][data-target="react-partial.embeddedData"]',
    );

    const compactPayload = (parsed: Record<string, unknown>): Record<string, unknown> | null => {
      const payload = typeof parsed.payload === "object" && parsed.payload !== null
        ? (parsed.payload as Record<string, unknown>)
        : parsed;
      const blob = typeof payload.blob === "object" && payload.blob !== null
        ? (payload.blob as Record<string, unknown>)
        : null;
      if (blob && Array.isArray(blob.rawLines) && blob.rawLines.every((line): line is string => typeof line === "string")) {
        blobRawLines = blob.rawLines.slice(0, 10_000);
        return null;
      }
      if (payload.issue || payload.pullRequest || payload.pull_request || payload.preloadedQueries || payload.diffSummaries) {
        return { payload };
      }
      return null;
    };

    let inspected = 0;
    for (const script of scripts) {
      if (inspected >= 6) break;
      inspected += 1;
      const raw = script.textContent ?? "";
      if (!raw || raw.length > MAX_SCRIPT_CHARS) continue;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          const picked = compactPayload(parsed as Record<string, unknown>);
          if (picked) embeddedPayloads.push(picked);
        }
      } catch {
      }
    }

    const textOf = (el: Element | null): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const blockTextOf = (el: Element | null): string => (el instanceof HTMLElement ? el.innerText : el?.textContent ?? "").trim();

    const title = textOf(document.querySelector('[data-testid="issue-title"],.js-issue-title,.gh-header-title .markdown-title,h1 bdi')) || undefined;
    const state = textOf(document.querySelector('[data-testid="header-state"],.gh-header-meta .State,.State')) || undefined;
    const author = textOf(document.querySelector('[data-testid="issue-body-header-author"],.gh-header-meta .author')) || undefined;
    const mainBodyEl = document.querySelector('[data-testid="issue-body-viewer"] .markdown-body,[data-testid="issue-body"] .markdown-body,.js-command-palette-issue-body .comment-body,.comment-body.markdown-body');
    const body = blockTextOf(mainBodyEl).slice(0, 40_000) || undefined;

    const comments: Array<{ author?: string; createdAt?: string; body: string }> = [];
    const seenBodies = new Set<Element>(mainBodyEl ? [mainBodyEl] : []);
    const containers = document.querySelectorAll('.js-comment-container,[data-testid="issue-comment"],.timeline-comment');
    for (const container of containers) {
      if (comments.length >= 100) break;
      const bodyEl = container.querySelector('.markdown-body,.comment-body');
      if (!bodyEl || seenBodies.has(bodyEl)) continue;
      seenBodies.add(bodyEl);
      const commentBody = blockTextOf(bodyEl).slice(0, 12_000);
      if (!commentBody || (body && commentBody === body && comments.length === 0)) continue;
      const commentAuthor = textOf(container.querySelector('.author,[data-testid="avatar-link"]')) || undefined;
      const timeEl = container.querySelector("relative-time,time");
      const createdAt = timeEl?.getAttribute("datetime") ?? (textOf(timeEl) || undefined);
      comments.push({
        ...(commentAuthor ? { author: commentAuthor } : {}),
        ...(createdAt ? { createdAt } : {}),
        body: commentBody,
      });
    }

    if (!blobRawLines && !embeddedPayloads.length && !title && !body && !comments.length) return null;
    return {
      ...(blobRawLines ? { blobRawLines } : {}),
      ...(embeddedPayloads.length ? { embeddedPayloads } : {}),
      ...(title ? { title } : {}),
      ...(state ? { state } : {}),
      ...(author ? { author } : {}),
      ...(body ? { body } : {}),
      ...(comments.length ? { comments } : {}),
    };
  } catch {
    return null;
  }
}

export function probeFeishuState(): {
  title?: string;
  docxToken?: string;
  block_map?: Record<string, unknown>;
  block_sequence?: string[];
  text?: string;
} | null {
  try {
    const win = window as unknown as Record<string, unknown>;
    const asRec = (v: unknown): Record<string, unknown> | null =>
      typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    const asStr = (v: unknown): string => (typeof v === "string" ? v : "");

    const candidates = [
      asRec(win.DATA),
      asRec(win.__INITIAL_STATE__),
      asRec(win.__SSR_DATA__),
    ].filter((x): x is Record<string, unknown> => x !== null);

    let title = "";
    let docxToken = "";
    let rawMap: Record<string, unknown> | null = null;
    let rawSeq: string[] | undefined;

    for (const root of candidates) {
      const clientVars = asRec(root.clientVars);
      const clientData = asRec(clientVars?.data) ?? asRec(root.data) ?? root;
      const docInfo = asRec(root.doc_info) ?? asRec(root.wiki_info) ?? asRec(clientData.doc_info);
      if (!title) title = asStr(clientData.title) || asStr(docInfo?.title) || asStr(root.title);
      if (!docxToken) docxToken = asStr(docInfo?.obj_token) || asStr(clientData.obj_token) || asStr(root.obj_token);
      if (!rawMap) {
        const bm = asRec(clientData.block_map) ?? asRec(root.block_map);
        if (bm) rawMap = bm;
      }
      if (!rawSeq && Array.isArray(clientData.block_sequence)) {
        rawSeq = clientData.block_sequence.filter((x): x is string => typeof x === "string").slice(0, 2_000);
      }
    }

    let safeMap: Record<string, unknown> | undefined;
    if (rawMap) {
      const out: Record<string, unknown> = {};
      let count = 0;
      let totalSize = 0;
      for (const [key, val] of Object.entries(rawMap)) {
        if (count >= 2_000 || totalSize >= 300_000) break;
        try {
          const serialized = JSON.stringify(val);
          if (!serialized || totalSize + serialized.length > 300_000) continue;
          out[key] = JSON.parse(serialized) as unknown;
          totalSize += serialized.length;
          count += 1;
        } catch {
        }
      }
      if (count > 0) safeMap = out;
    }

    if (!safeMap && !docxToken) return null;
    return {
      ...(title ? { title } : {}),
      ...(docxToken ? { docxToken } : {}),
      ...(safeMap ? { block_map: safeMap } : {}),
      ...(rawSeq?.length ? { block_sequence: rawSeq } : {}),
    };
  } catch {
    return null;
  }
}

export function probeYuqueState(): {
  title?: string;
  body?: string;
  content?: string;
  bookId?: string | number;
  slug?: string;
} | null {
  try {
    const win = window as unknown as Record<string, unknown>;
    const appData = typeof win.appData === "object" && win.appData !== null ? (win.appData as Record<string, unknown>) : null;
    if (!appData) return null;
    const doc = typeof appData.doc === "object" && appData.doc !== null ? (appData.doc as Record<string, unknown>) : null;
    const book = typeof appData.book === "object" && appData.book !== null ? (appData.book as Record<string, unknown>) : null;
    const title = typeof doc?.title === "string" ? doc.title.slice(0, 500) : undefined;
    const body = typeof doc?.body === "string" ? doc.body.slice(0, 300_000) : undefined;
    const content = typeof doc?.content === "string" ? doc.content.slice(0, 300_000) : undefined;
    const rawBookId = doc?.book_id ?? book?.id;
    const bookId = typeof rawBookId === "string" || typeof rawBookId === "number" ? rawBookId : undefined;
    const slug = typeof doc?.slug === "string" ? doc.slug.slice(0, 200) : undefined;
    if (!title && !body && !content && bookId === undefined) return null;
    return {
      ...(title ? { title } : {}),
      ...(body ? { body } : {}),
      ...(content ? { content } : {}),
      ...(bookId !== undefined ? { bookId } : {}),
      ...(slug ? { slug } : {}),
    };
  } catch {
    return null;
  }
}

export function probeNotionState(): {
  title?: string;
  recordMap?: { block: Record<string, unknown> };
  text?: string;
} | null {
  try {
    const win = window as unknown as Record<string, unknown>;
    const asRec = (v: unknown): Record<string, unknown> | null =>
      typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

    let rawRecordMap: Record<string, unknown> | null = null;
    const nextData = asRec(win.__NEXT_DATA__);
    const pageProps = asRec(asRec(nextData?.props)?.pageProps);
    if (asRec(pageProps?.recordMap)) rawRecordMap = asRec(pageProps?.recordMap);
    if (!rawRecordMap && asRec(win.__recordMap)) rawRecordMap = asRec(win.__recordMap);

    if (!rawRecordMap) {
      const script = document.getElementById("__NEXT_DATA__");
      const raw = script?.textContent ?? "";
      if (raw && raw.length <= 400_000) {
        try {
          const parsed = asRec(JSON.parse(raw));
          const parsedProps = asRec(asRec(parsed?.props)?.pageProps);
          rawRecordMap = asRec(parsedProps?.recordMap);
        } catch {
        }
      }
    }

    const rawBlocks = asRec(rawRecordMap?.block);
    if (!rawBlocks) return null;

    const safeBlocks: Record<string, unknown> = {};
    let count = 0;
    let totalSize = 0;
    for (const [key, entry] of Object.entries(rawBlocks)) {
      if (count >= 2_000 || totalSize >= 300_000) break;
      const rec = asRec(entry);
      const val = asRec(rec?.value) ?? rec;
      if (!val || typeof val.type !== "string") continue;
      const compact = {
        value: {
          id: typeof val.id === "string" ? val.id : key,
          type: val.type,
          ...(asRec(val.properties) ? { properties: val.properties } : {}),
          ...(asRec(val.format) ? { format: val.format } : {}),
          ...(Array.isArray(val.content) ? { content: val.content.filter((c): c is string => typeof c === "string") } : {}),
        },
      };
      try {
        const serialized = JSON.stringify(compact);
        if (!serialized || totalSize + serialized.length > 300_000) continue;
        safeBlocks[key] = JSON.parse(serialized) as unknown;
        totalSize += serialized.length;
        count += 1;
      } catch {
      }
    }

    if (count === 0) return null;
    return {
      title: document.title || undefined,
      recordMap: { block: safeBlocks },
    };
  } catch {
    return null;
  }
}
