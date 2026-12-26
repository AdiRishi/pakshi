import { isNeverOld, readPlace } from "@repo/definition/values";

import { runIn } from "../calling/context.ts";
import { canIndex } from "./html.ts";
import type { joinSite, SiteBindings } from "./join-site.ts";
import { tellFailure, type Work } from "./log.ts";

type Site = ReturnType<typeof joinSite>;
interface Handler {
  readonly fetch: (request: Request) => Promise<Response> | Response;
}

/** The same address can come from a layout, its index page and the site's own list. */
function candidates(
  { definition: { languages, pages }, sitemap }: Site,
  routes: readonly string[],
) {
  const own = new Set([pages.signIn, pages.account, pages.checkout, pages.payment, pages.order]);
  const paths = new Map<string, { path: string; language: string; route: string }>();
  for (const pattern of [...routes, ...sitemap]) {
    const route = pattern.replace(/(?<=.)\/$/u, "");
    if (!route.startsWith("/") || !readPlace(route) || route.includes("#")) continue;
    for (const language of languages) {
      const path = route.replaceAll(/\$language(?=\/|$)/gu, language);
      if (path.includes("$") || paths.has(path)) continue;
      const bare = new URL(path, "https://site").pathname;
      if ((bare !== "/" && isNeverOld(bare)) || own.has(bare) || own.has(route)) continue;
      paths.set(path, { path, language, route });
    }
  }
  return [...paths.values()];
}

/** A request for the sitemap can carry a session or a draft. Check each page as a new visitor. */
export function sitemapOf(site: Site, handler: Handler) {
  let cached: { origin: string; until: number; body: string } | undefined;
  return async (
    request: Request,
    routes: readonly string[] = [],
    env: SiteBindings,
    work: Work,
  ) => {
    const { origin } = new URL(request.url);
    if (!cached || cached.origin !== origin || cached.until <= Date.now()) {
      const pages = candidates(site, routes);
      if (!pages.length) return site.passOn(request, env, work);
      const check = async (path: string) => {
        const page = new Request(new URL(path, origin), { headers: { Accept: "text/html" } });
        const { visit } = site.openWithoutAsking(page, site.contextFor(page, env, work));
        try {
          const response = await runIn(visit, () => handler.fetch(page));
          return (await canIndex(response)) && !visit.hasPrivateLink;
        } catch (error) {
          tellFailure(
            "A page couldn't be checked for the sitemap",
            work,
            { route: "/sitemap.xml" },
            error,
          );
          return false;
        }
      };
      const checked = [];
      for (const page of pages) checked.push({ ...page, visible: await check(page.path) });
      // A crawler can ask for several files in a row. Keep the checks, never the HTML.
      cached = {
        origin,
        until: Date.now() + (work.isOnline ? 300_000 : 0),
        body: JSON.stringify(checked),
      };
    }
    return site.passOn(new Request(request.url, { method: "POST", body: cached.body }), env, work);
  };
}
