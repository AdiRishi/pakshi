import type { SiteLook } from "@repo/definition";
import {
  isTruePath,
  localProofHeader,
  studioOriginPath,
  type SiteCaller,
} from "@repo/definition/hosting";
import {
  cameFromHeader,
  handlerName,
  selectionPrefix,
  type HandleAnswer,
  type HandleMessage,
} from "@repo/definition/wire";
import type { JsonObject } from "@repo/module/site";

import { callerOf, checkSelection } from "../calling/calls.ts";
import type {
  CloudflareStep,
  RunEvent,
  WorkflowsBinding,
} from "../calling/cloudflare-workflows.ts";
import { type Context, contextOf, runIn } from "../calling/context.ts";
import { readCookie, signInOf, visitorOf } from "../calling/cookies.ts";
import { type AnySite, type FilesOfTexts, type StudioFiles, partsOfSite } from "../define-site.ts";
import { signInPath } from "../features/accounts.ts";
import { selectRecipients } from "../handlers/audiences.ts";
import { UnknownHandler } from "../handlers/registry.ts";
import { receive, webhookAt } from "../handlers/webhooks.ts";
import { wayBack } from "../react/way-back.ts";
import { introduce, runtimeIn } from "./introduce.ts";
import { beginWork, tellFailure, type Work } from "./log.ts";
import { isPage, languagesReadBy, pageOf } from "./page.ts";
import { pageOfForm, postedAction } from "./posted-form.ts";
import type { Draft } from "./preview.ts";
import { askForWords } from "./questions.ts";
import { runWorkflow } from "./run-workflow.ts";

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

export interface SiteParts {
  readonly site: AnySite;
  readonly turnstileActions?: readonly string[];
  /** What `src/texts` holds. */
  readonly texts?: FilesOfTexts;
  readonly studio?: StudioFiles;
  /** What its stylesheet says, for emails. */
  readonly look?: SiteLook;
  /** What the addresses of TanStack Start's server functions begin with. An app can be without it. */
  readonly serverFunctions?: string | undefined;
}

/** What somebody sees who opens a page. */
interface Opened {
  readonly visit: Context;
  readonly draft: Draft | null;
  readonly studio: string | null;
}

const isForRuntime = (path: string) => path === "/pakshi/handle" || path === "/pakshi/definition";

/** What the site's Worker does for Pakshi, whoever answers for the pages. */
export function joinSite({
  site,
  texts,
  look,
  serverFunctions,
  studio,
  turnstileActions,
}: SiteParts) {
  const { definition, registry, sitemap, beforeRequest } = partsOfSite(site, texts, look, studio);
  const release = introduce(
    turnstileActions?.length ? { ...definition, turnstileActions } : definition,
  );
  const own = { extension: null, signInPath: signInPath(definition) };
  const ask = callerOf({ ...own, actor: "visitor" });
  const askAsBusiness = callerOf({ ...own, actor: "business" });
  const business = { actor: "business", extension: null, definition, ask: askAsBusiness } as const;

  /** For work that no visitor began. */
  const contextIn = (
    env: SiteBindings,
    origin: string | null,
    work: Work,
    readUser?: () => Promise<string | null>,
  ) =>
    contextOf({
      work,
      site: { ask, definition },
      askRuntime: (call) => release.ask(env, call, work, readUser),
      findSecret: (name) => findText(env, name),
      workflows: env.WORKFLOWS,
      ...(env.VERSION &&
        "timestamp" in env.VERSION && {
          workflowAttempt: async (restart) => {
            try {
              await askAsBusiness("workflows.attempted", { restart });
            } catch (error) {
              tellFailure("Could not record a workflow attempt", work, {}, error, "warn");
            }
          },
        }),
      onlyLooks: env.PREVIEW !== undefined,
      origin,
    });

  /** For a request, before anybody knows who sent it. */
  function contextFor(
    request: Request,
    env: SiteBindings,
    work: Work,
    readUser?: () => Promise<string | null>,
  ): Context {
    const page = pageOf(request);
    return {
      ...contextIn(env, new URL(request.url).origin, work, readUser),
      ...(env.VERSION && { version: env.VERSION.id }),
      page,
      country: request.headers.get("CF-IPCountry"),
      reads: languagesReadBy(request, page, definition),
      cameFrom: wayBack(
        request.headers.get(cameFromHeader) ?? request.headers.get("Referer"),
        request.url,
      ),
    };
  }

  async function handle(request: Request, context: Context): Promise<HandleAnswer> {
    // SAFETY: Only the Runtime gets here, and it sends only this.
    const { handler: name, input, run, pressedBy } = (await request.json()) as HandleMessage;
    try {
      const here = { ...context, run, pressedBy };
      const ok = await runIn(here, async () => {
        let handler = name;
        if (pressedBy?.selection !== undefined) {
          if (!name.startsWith(selectionPrefix))
            throw new Error("Missing audience handler prefix.");
          handler = name.slice(selectionPrefix.length);
          const prefix = handlerName("audience", "");
          if (handler.startsWith(prefix)) {
            const full = handler.slice(prefix.length);
            const selector = registry.audiences.get(full);
            if (!selector)
              throw new UnknownHandler(`This version of the site has no audience "${full}".`);
            return selectRecipients(selector, pressedBy, await checkSelection(here, handler));
          }
          await checkSelection(here, handler);
        }
        // SAFETY: The Runtime sends an object to every handler.
        return registry.run(handler, input as JsonObject);
      });
      return { ok };
    } catch (error) {
      if (error instanceof UnknownHandler) return { failed: error.message, isUnknown: true };
      tellFailure("A handler failed", context.work, { handler: name }, error);
      return { failed: error instanceof Error ? error.message : String(error) };
    }
  }

  /** The page before anybody was asked, so without a draft. */
  function openWithoutAsking(request: Request, context: Context): Opened {
    const done = isPage(request) ? readCookie(request, "done") : null;
    const visit: Context = {
      ...context,
      isOpened: request.method === "GET" || request.method === "HEAD",
      visitor: { ...visitorOf(request), preview: null },
      done,
      ...signInOf(request),
      heads: [],
      // The page says it once.
      newCookies: done === null ? [] : [{ kept: "done", value: null, seconds: 0 }],
    };
    return { visit, draft: null, studio: null };
  }

  return {
    definition,
    sitemap,
    /** The Runtime authenticates its binding separately, including on a developer's computer. */
    beforeRequest(request: Request, pathname: string) {
      if (isForRuntime(pathname)) return;
      return beforeRequest?.(request);
    },
    ask,
    openWithoutAsking,
    contextIn,
    contextFor,

    /** Sends a visitor's request on to the Runtime, which has the page or the file. */
    // A visitor's request can't be changed.
    passOn: (request: Request, env: SiteBindings, work: Work) =>
      release.ask(env, new Request(request), work),

    /** Answers everything below `/pakshi/`. `caller` is what the binding says through which it came. */
    async answerPakshi(
      request: Request,
      env: SiteBindings,
      work: Work,
      caller: SiteCaller,
      readUser?: () => Promise<string | null>,
    ) {
      const { pathname } = new URL(request.url);
      const webhook = webhookAt(pathname);
      if (webhook !== null)
        return runIn(contextFor(request, env, work), () =>
          receive(registry.webhooks, webhook, request, { scope: business, work }),
        );
      if (!isForRuntime(pathname)) return release.ask(env, new Request(request), work, readUser);
      const proof = await checkRuntime(request, env, work, caller);
      if (proof !== true)
        return new Response("Not found", {
          status: 404,
          ...(proof !== null && { headers: { [localProofHeader]: String(proof) } }),
        });
      return pathname === "/pakshi/definition"
        ? new Response(release.text, { headers: { "Content-Type": "application/json" } })
        : Response.json(await handle(request, contextFor(request, env, work)));
    },

    /** Finds out what a page has to know about its visitor before it is made. */
    async open(request: Request, context: Context): Promise<Opened> {
      const visiting = visitorOf(request);
      // Without one, the cookie of an old preview means nothing.
      const draft =
        visiting.preview === null
          ? null
          : await runIn({ ...context, visitor: visiting }, () => ask("data.preview", {}));
      const visitor = { ...visiting, preview: draft && visiting.preview };
      const { visit } = openWithoutAsking(request, context);
      const onlyLooks = context.onlyLooks || draft !== null;
      // Studio frames the live page before the first draft exists.
      const framed = request.headers.get("Sec-Fetch-Dest") === "iframe";
      const studio = framed || draft !== null ? await studioOrigin(context) : null;
      return { draft, studio, visit: { ...visit, visitor, onlyLooks } };
    },

    /** What staff wrote for the forms of the page, which it only needs when it renders. */
    askForWords(request: Request, visit: Context) {
      const isForm = postedAction(request, serverFunctions) !== null;
      const asked = isForm ? pageOfForm(request) : request;
      return runIn(visit, () => askForWords(asked, definition, ask));
    },

    /** Cloudflare Workflows calls it, through a class that the site's Worker exports. */
    runWorkflow(event: RunEvent, step: CloudflareStep, env: SiteBindings, isOnline: boolean) {
      const { origin, pressedBy } = event.payload;
      // Cloudflare can wake it up many times, and all of them have this ID.
      const work = beginWork(event.instanceId.slice(0, 16), isOnline);
      const context = { ...contextIn(env, origin, work), run: event.instanceId, pressedBy };
      return runWorkflow(registry, event, step, context, askAsBusiness);
    },
  };
}

/**
 * Cloudflare says it with the `props` of the binding. A server on a developer's computer loses them, so
 * there the site asks its Runtime whether this is a request of its own. One online never says yes.
 * Miniflare answers with 503 while the local binding has no Worker. Only the Runtime can reject a proof.
 */
async function checkRuntime(
  { headers }: Request,
  env: SiteBindings,
  { isOnline }: Work,
  { from }: SiteCaller,
) {
  if (from === "pakshi") return true;
  const proof = headers.get(localProofHeader);
  if (isOnline || proof === null) return null;
  const answer = await runtimeIn(env).fetch(
    new Request(new URL(isTruePath, "https://runtime"), { headers: { [localProofHeader]: proof } }),
  );
  await answer.body?.cancel();
  if (answer.status === 503) return "unavailable";
  const said = answer.headers.get(localProofHeader);
  return said === null ? null : said === "true";
}

async function studioOrigin({ askRuntime }: Context) {
  const response = await askRuntime(
    () => new Request(new URL(studioOriginPath, "https://runtime")),
  );
  return response.ok ? (URL.parse(await response.text())?.origin ?? null) : null;
}

function findText(env: SiteBindings, name: string) {
  // SAFETY: Cloudflare gives a secret as text, and only the names in the definition's `secrets` are asked for.
  const texts = env as SiteBindings & { readonly [name: string]: string | undefined };
  return texts[name];
}
