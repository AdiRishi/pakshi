import type { Seo } from "@repo/module/site";
import type { AnyRouter } from "@tanstack/react-router";

import { type RouteHead, seoHead } from "../react/seo-head.ts";
import { fillHeads, pathOf } from "./heads.ts";

const heads = new Map<string, RouteHead>();

/** Keeps what the entries say that a query has read, until the page for one of them is there. */
export function keepHeads(entries: readonly Seo[]) {
  for (const seo of entries) heads.set(pathOf(seo.url), seoHead(seo));
}

/** What the router of the server hands over to the one of the browser. */
export interface HandedOver {
  readonly pakshi?: {
    /** About the page that the server made, if it is the one of an entry. */
    readonly seo?: Seo | undefined;
  };
}

/** Stands around the site's `getRouter`, before TanStack Start takes over the page of the server. */
export const withHeads =
  <One extends AnyRouter>(getRouter: () => One | Promise<One>) =>
  async () => {
    const router = await getRouter();
    const { hydrate } = router.options;
    router.options.hydrate = async (data: HandedOver | undefined) => {
      const seo = data?.pakshi?.seo;
      if (seo) keepHeads([seo]);
      await hydrate?.call(router.options, data);
    };
    fillHeads(router, (path) => heads.get(path));
    return router;
  };
