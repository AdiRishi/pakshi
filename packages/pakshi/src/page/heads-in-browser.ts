import type { Seo } from "@repo/module/site";

import { type RouteHead, seoHead } from "../react/seo-head.ts";
import { fillHeads, pathOf } from "./heads.ts";

const heads = new Map<string, RouteHead>();

/** Keeps what the entries say that a query has read, until the page for one of them is there. */
export function keepHeads(entries: readonly Seo[]) {
  for (const seo of entries) heads.set(pathOf(seo.url), seoHead(seo));
}

/** Of the tags that `seoHead` writes, those that the server's page has. */
function headOfDocument(): RouteHead | undefined {
  if (!document.querySelector('link[rel="canonical"]')) return undefined;
  const read = <Kept>(selector: string, keep: (one: (name: string) => string) => Kept) =>
    [...document.head.querySelectorAll(selector)].map((element) =>
      keep((name) => element.getAttribute(name) ?? ""),
    );
  return {
    meta: [
      { title: document.title },
      ...read('meta[name="description"], meta[name="twitter:card"]', (one) => ({
        name: one("name"),
        content: one("content"),
      })),
      ...read('meta[property^="og:"]', (one) => ({
        property: one("property"),
        content: one("content"),
      })),
    ],
    links: [
      ...read('link[rel="canonical"]', (one) => ({ rel: "canonical", href: one("href") })),
      ...read('link[rel="alternate"][hreflang]', (one) => ({
        rel: "alternate",
        hrefLang: one("hreflang"),
        href: one("href"),
      })),
    ],
  };
}

type Router = Parameters<typeof fillHeads>[0];

/** Stands around the site's `getRouter`, before TanStack Start takes over the page of the server. */
export const withHeads =
  <One extends Router>(getRouter: () => One | Promise<One>) =>
  async () => {
    const router = await getRouter();
    const first = headOfDocument();
    if (first) heads.set(pathOf(location.href), first);
    fillHeads(router, (path) => heads.get(path));
    return router;
  };
