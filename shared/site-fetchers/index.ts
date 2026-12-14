import { devErrorsFetcher } from "./dev-errors.js";
import { feishuFetcher } from "./feishu.js";
import { githubFetcher } from "./github.js";
import { googleDocsFetcher } from "./google-docs.js";
import { notionFetcher, yuqueFetcher } from "./notion-yuque.js";
import type { SiteFetcher } from "./types.js";

export const defaultSiteFetchers: readonly SiteFetcher[] = [
  googleDocsFetcher,
  feishuFetcher,
  notionFetcher,
  yuqueFetcher,
  githubFetcher,
  devErrorsFetcher,
];

export {
  googleDocsFetcher,
  feishuFetcher,
  notionFetcher,
  yuqueFetcher,
  githubFetcher,
  devErrorsFetcher,
};

export {
  DEFAULT_SITE_FETCH_TIMEOUT_MS,
  isAllowedSiteFetchTarget,
  runSiteFetchers,
  type RunSiteFetchersInput,
  type RunSiteFetchersOptions,
} from "./registry.js";

export {
  csvToMarkdownTable,
  csvToMarkdownTableWithMeta,
  decodeHtmlEntities,
  finalizeSiteFetch,
  htmlToCleanText,
  parseCsvRows,
} from "./text-utils.js";

export type {
  FinalizedSiteFetch,
  PageTextSource,
  SiteFetchContext,
  SiteFetchRequest,
  SiteFetchResponse,
  SiteFetchResult,
  SiteFetcher,
  SitePageProbe,
} from "./types.js";
