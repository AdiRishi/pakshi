import type { SiteLook } from "@repo/definition";
import {
  requestHeaderName,
  type SiteCaller,
  versionHeaderName,
  whichVersionHeaderName,
} from "@repo/definition/hosting";
// For the Worker that the Vite plugin builds. A site never imports it.
import { cameFromHeader, type HandleAnswer, type HandleMessage } from "@repo/definition/wire";
import { requestIdOf } from "@repo/module/log";
import type { ValueObject } from "@repo/module/site";

import { callerOf } from "./calling/calls.ts";
import type { CloudflareStep, RunEvent, WorkflowsBinding } from "./calling/cloudflare-workflows.ts";
import { contextOf, runIn, type Context } from "./calling/context.ts";
import { leaveCookies, readCookie, signInOf, visitorOf } from "./calling/cookies.ts";
import { decode } from "./data/decode.ts";
import { type FilesOfTexts, partsOfSite, type AnySite } from "./define-site.ts";
import { signInPath } from "./features/accounts.ts";
import { UnknownHandler } from "./handlers/registry.ts";
import { receive, webhookAt } from "./handlers/webhooks.ts";
import { wayBack } from "./react/way-back.ts";
import { introduce } from "./worker/introduce.ts";
import { beginWork, catchPageErrors, tellFailure, tellRequest, type Work } from "./worker/log.ts";
import { withoutScripts } from "./worker/no-scripts.ts";
import { isPage, languagesReadBy, pageOf } from "./worker/page.ts";
import { answerPostedForm, isPostedForm, pageOfForm } from "./worker/posted-form.ts";
import { asPreview } from "./worker/preview.ts";
import { askForWords } from "./worker/questions.ts";
import { leadToOwnPages } from "./worker/redirects.ts";
import { runWorkflow } from "./worker/run-workflow.ts";

export { endHandlers, startHandlers } from "./handlers/loading.ts";
export { connect, serve } from "./page/connect.ts";
export {
  findFunction,
  prepareRouter,
  watchFunction,
  watchRequest,
  watchRouter,
} from "./worker/tanstack.ts";

/** What a deployment gives to the site's Worker, beside one text for each of its secrets. */
export interface SiteBindings {
  /** The Runtime Worker. */
  readonly PAKSHI: { readonly fetch: (request: Request) => Promise<Response> };
  /** Runs the site's workflows. Only a site that has some gets it. */
  readonly WORKFLOWS?: WorkflowsBinding;
  /** Which version of this Worker runs. Local development has none. */
  readonly VERSION?: { readonly id: string };
  /** Only a build has it that somebody looks at and visitors don't get. The text means nothing. */
  readonly PREVIEW?: string;
}

interface SiteWorker {
  readonly site: AnySite;
  /** The site's own `src/server.ts`, or else TanStack Start. */
  readonly handler: { readonly fetch: (request: Request) => Promise<Response> | Response };
  /** What `src/texts` holds. */
  readonly texts?: FilesOfTexts;
  /** What its stylesheet says, for emails. */
  readonly look?: SiteLook;
}

/** Joins a site with its pages and with the Runtime. */
export function createSiteWorker({ site, handler, texts, look }: SiteWorker) {
  catchPageErrors();
  const { definition, registry } = partsOfSite(site, texts, look);
  const release = introduce(definition);
  const contextIn = (site: Context["site"], env: SiteBindings, origin: string, work: Work) =>
    contextOf({
      work,
      site,
      askRuntime: (call) => {
        call.headers.set(requestHeaderName, work.request);
        return release.ask(env, call, work, { isOwn: true });
      },
      findSecret: (name) => findText(env, name),
      workflows: env.WORKFLOWS,
      onlyLooks: env.PREVIEW !== undefined,
      origin,
    });
  const own = { extension: null, signInPath: signInPath(definition) };
  const ask = callerOf({ ...own, actor: "visitor" });
  const askAsBusiness = callerOf({ ...own, actor: "business" });
  const business = { actor: "business", extension: null, definition, ask: askAsBusiness } as const;

  const known = { ask, definition };

  async function handle(request: Request, context: Context): Promise<HandleAnswer> {
    // SAFETY: Only the Runtime gets here, and it sends only this.
    const { handler: name, input, run, pressedBy } = (await request.json()) as HandleMessage;
    try {
      return {
        // SAFETY: Every handler gets an object.
        ok: await runIn({ ...context, run, pressedBy }, () =>
          registry.run(
            name,
            // Another service can write an object that looks like a value of Pakshi.
            (registry.isWebhook(name) ? input : decode(input)) as ValueObject,
          ),
        ),
      };
    } catch (error) {
      if (error instanceof UnknownHandler) return { failed: error.message, isUnknown: true };
      tellFailure("A handler failed", context.work, { handler: name }, error);
      return { failed: error instanceof Error ? error.message : String(error) };
    }
  }

  async function answer(
    request: Request,
    env: SiteBindings,
    work: Work,
    caller: SiteCaller,
  ): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    const page = pageOf(request);
    const context = {
      ...contextIn(known, env, origin, work),
      page,
      reads: languagesReadBy(request, page, definition),
      cameFrom: wayBack(
        request.headers.get(cameFromHeader) ?? request.headers.get("Referer"),
        request.url,
      ),
    };

    if (pathname === "/pakshi/handle" || pathname === "/pakshi/definition") {
      if (caller.from !== "pakshi") return new Response("Not found", { status: 404 });
      return pathname === "/pakshi/definition"
        ? new Response(release.text, { headers: { "Content-Type": "application/json" } })
        : Response.json(await handle(request, context));
    }
    const webhook = webhookAt(pathname);
    if (webhook !== null)
      return runIn(context, () =>
        receive(registry.webhooks, webhook, request, { scope: business, work }),
      );
    // A visitor's request can't be changed.
    if (pathname.startsWith("/pakshi/")) return release.ask(env, new Request(request), work);

    const visiting = visitorOf(request);
    // Without one, the cookie of an old preview means nothing.
    const draft =
      visiting.preview === null
        ? null
        : await runIn({ ...context, visitor: visiting }, () => ask("data.preview", {}));
    const visitor = { ...visiting, preview: draft && visiting.preview };
    const onlyLooks = context.onlyLooks || draft !== null;
    const isPosted = isPostedForm(request);
    const asked = isPosted ? pageOfForm(request) : request;
    const done = isPage(request) ? readCookie(request, "done") : null;
    const visit: Context = {
      ...context,
      isOpened: request.method === "GET" || request.method === "HEAD",
      visitor,
      wordsAsked: runIn({ ...context, visitor }, () => askForWords(asked, definition, ask)),
      onlyLooks,
      done,
      ...signInOf(request),
      heads: [],
      // The page says it once.
      newCookies: done === null ? [] : [{ kept: "done", value: null, seconds: 0 }],
    };
    const toSite = (one: Request) => runIn(visit, () => handler.fetch(one));
    const answered = await (isPosted ? answerPostedForm(request, visit, toSite) : toSite(request));
    const response = await leadToOwnPages(request, answered);
    const isThere = async (page: URL) => (await toSite(new Request(page, request))).status !== 404;
    const isRead = request.method === "GET" || request.method === "HEAD";
    if (madeByPakshi.has(pathname) && !hasOwn(response))
      return release.ask(env, new Request(request), work);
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
    const shown = onlyLooks ? asPreview(finished, draft) : finished;
    const answer = leaveCookies(visit, shown);
    return nameVersion(request, env, visit.hasPrivateLink ? keepPrivate(answer) : answer);
  }

  return {
    /** `caller` is what the binding says through which the request came. A visitor has none. */
    fetch(request: Request, env: SiteBindings, caller: SiteCaller = {}): Promise<Response> {
      const work = beginWork(requestIdOf(request), env.VERSION !== undefined);
      return tellRequest(request, work, () => answer(request, env, work, caller));
    },

    /** Cloudflare Workflows calls it, through the class that the build adds to the site's Worker. */
    runWorkflow(event: RunEvent, step: CloudflareStep, env: SiteBindings) {
      const { origin, pressedBy } = event.payload;
      // Cloudflare can wake it up many times, and all of them have this ID.
      const context = {
        ...contextIn(
          known,
          env,
          origin,
          beginWork(event.instanceId.slice(0, 16), env.VERSION !== undefined),
        ),
        run: event.instanceId,
        pressedBy,
      };
      return runWorkflow(registry, event, step, context, askAsBusiness);
    },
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

/** Staff can give the old address up, so a browser has to ask again. */
const movedTo = ({ href }: URL) =>
  new Response(null, { status: 301, headers: { Location: href, "Cache-Control": "no-cache" } });

/** Neither search engines nor other sites get to know an address that opens something private. */
function keepPrivate(response: Response) {
  const answer = new Response(response.body, response);
  answer.headers.set("Cache-Control", "no-store");
  answer.headers.set("Referrer-Policy", "same-origin");
  answer.headers.set("X-Robots-Tag", "noindex");
  return answer;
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

function findText(env: SiteBindings, name: string) {
  // SAFETY: Cloudflare gives a secret as text, and only the names in the definition's `secrets` are asked for.
  const texts = env as SiteBindings & { readonly [name: string]: string | undefined };
  return texts[name];
}
