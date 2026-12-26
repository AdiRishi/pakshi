import type { Seo } from "@repo/module/site";

import { type RouteHead, seoHead } from "../react/seo-head.ts";
import { pathOf } from "./heads.ts";

const heads = new Map<string, RouteHead>();

/** Keeps what the entries say that a query has read, until the page for one of them is there. */
export function keepHeads(entries: readonly Seo[]) {
  for (const seo of entries) heads.set(pathOf(seo.url), seoHead(seo));
}

/** What the entry with this address says about its page, if a query has read it. */
export const headOf = (path: string) => heads.get(path);
