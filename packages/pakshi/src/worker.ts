import {
  type SiteCaller,
  versionHeaderName,
  whichVersionHeaderName,
} from "@repo/definition/hosting";
// For the Worker that the Vite plugin builds. A site never imports it.
import { requestIdOf } from "@repo/module/log";

import type { CloudflareStep, RunEvent } from "./calling/cloudflare-workflows.ts";
import { runIn } from "./calling/context.ts";
import { leaveCookies } from "./calling/cookies.ts";
import { withoutScripts } from "./worker/html.ts";
import { joinSite, type SiteBindings, type SiteParts } from "./worker/join-site.ts";
import { beginWork, catchPageErrors, tellRequest, type Work } from "./worker/log.ts";
import { protectPage } from "./worker/page.ts";
import { answerPostedForm, postedAction } from "./worker/posted-form.ts";
import { asPreview } from "./worker/preview.ts";
import { leadToOwnPages, movedTo } from "./worker/redirects.ts";
import { sitemapOf } from "./worker/sitemap.ts";

export type { SiteBindings } from "./worker/join-site.ts";
export { endHandlers, startHandlers } from "./handlers/loading.ts";
export { connect, serve } from "./page/connect.ts";
export {
  findFunction,
  prepareRouter,
  prepareRouterOfApp,
  watchFunction,
  watchRequest,
  watchRouter,
} from "./worker/tanstack.ts";

interface SiteWorker extends SiteParts {
  /** The site's own `src/server.ts`, or else TanStack Start. */
  readonly handler: { readonly fetch: (request: Request) => Promise<Response> | Response };
}

/** Joins a site with its pages and with the Runtime. */
export function createSiteWorker({ handler, ...parts }: SiteWorker) {
  catchPageErrors();
  const joined = joinSite(parts);
  const { ask } = joined;
  const sitemap = sitemapOf(joined, handler);

  async function answer(
    request: Request,
    env: SiteBindings,
    work: Work,
    caller: SiteCaller,
  ): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    const early = joined.beforeRequest(request, pathname);
    if (early) return nameVersion(request, env, early);
    if (pathname.startsWith("/pakshi/")) return joined.answerPakshi(request, env, work, caller);

    const {
      visit: opened,
      draft,
      studio,
    } = await joined.open(request, joined.contextFor(request, env, work));
    const visit = { ...opened, wordsAsked: joined.askForWords(request, opened) };
    const toSite = (one: Request) => runIn(visit, () => handler.fetch(one));
    const action = postedAction(request, parts.serverFunctions);
    const answered = await (action === null
      ? toSite(request)
      : answerPostedForm(request, action, visit, toSite));
    const response = await leadToOwnPages(request, answered);
    const isThere = async (page: URL) => (await toSite(new Request(page, request))).status !== 404;
    const isRead = request.method === "GET" || request.method === "HEAD";
    if (madeByPakshi.has(pathname) && !hasOwn(response)) {
      if (pathname === "/sitemap.xml") {
        if (!isRead) return new Response(null, { status: 405 });
        if (request.method === "GET") return sitemap(request, visit.routes, env, work);
      }
      return joined.passOn(request, env, work);
    }
    const sameWithoutSlash = isRead ? slashRedirect(request, response) : null;
    if (isRead && (response.status === 404 || sameWithoutSlash)) {
      const { search } = new URL(request.url);
      const moved = await runIn(visit, () => ask("data.find_moved", { path: pathname + search }));
      // A page wins, and the router sent this on before it knew whether there is one.
      const hasPage =
        moved !== null && sameWithoutSlash !== null && (await isThere(sameWithoutSlash));
      if (moved !== null && !hasPage) return movedTo(new URL(moved, origin));
    }
    if (sameWithoutSlash) return movedTo(sameWithoutSlash);
    const finished = visit.hasNoScripts ? withoutScripts(response) : response;
    const shown = visit.onlyLooks ? asPreview(finished, draft, studio) : finished;
    const answer = leaveCookies(visit, shown);
    visit.countPage?.(request, answer);
    return nameVersion(request, env, protectPage(answer, studio, visit.hasPrivateLink));
  }

  return {
    /** `caller` is what the binding says through which the request came. A visitor has none. */
    fetch(request: Request, env: SiteBindings, caller: SiteCaller = {}): Promise<Response> {
      const work = beginWork(requestIdOf(request), env.VERSION !== undefined);
      return tellRequest(request, joined.definition, work, () =>
        answer(request, env, work, caller),
      );
    },

    /** Cloudflare Workflows calls it, through the class that the build adds to the site's Worker. */
    runWorkflow: (event: RunEvent, step: CloudflareStep, env: SiteBindings) =>
      joined.runWorkflow(event, step, env, env.VERSION !== undefined),
  };
}

/**
 * TanStack Router sends `/news/` on to `/news`, as a temporary redirect and before it knows whether
 * there is such a page. Search engines should keep the address, and an old one needs a single step.
 */
function slashRedirect({ url }: Request, { status, headers }: Response) {
  const location = headers.get("Location");
  if (status !== 307 || location === null) return null;
  const [from, to] = [new URL(url), new URL(location, url)];
  const bare = ({ origin, pathname, search }: URL) =>
    origin + pathname.replace(/\/$/u, "") + search;
  return bare(from) === bare(to) ? to : null;
}

const madeByPakshi = new Set(["/sitemap.xml", "/robots.txt"]);
/** A page means that a route for any address answered, or that there is none. */
const hasOwn = ({ ok, headers }: Response) =>
  ok && headers.get("Content-Type")?.includes("text/html") !== true;

/** Cloudflare can answer from another version than a deployment asks for, so it asks who answered. */
function nameVersion(request: Request, { VERSION }: SiteBindings, response: Response) {
  if (!VERSION || !request.headers.has(whichVersionHeaderName)) return response;
  const named = new Response(response.body, response);
  named.headers.set(versionHeaderName, VERSION.id);
  return named;
}
