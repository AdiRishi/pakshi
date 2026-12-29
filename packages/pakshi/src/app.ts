import type { SiteCaller } from "@repo/definition/hosting";
import { isEmailAddress } from "@repo/definition/values";
import type { AppUser } from "@repo/definition/wire";
import { requestIdOf } from "@repo/module/log";
import { authorError } from "@repo/module/site";
import { isRedirect } from "@tanstack/react-router";
// For `src/pakshi.gen.ts`, which Pakshi writes in an app that has a Worker of its own.
import { WorkflowEntrypoint } from "cloudflare:workers";

import type { CloudflareStep, RunEvent } from "./calling/cloudflare-workflows.ts";
import { type Context, runIn } from "./calling/context.ts";
import { leaveCookies } from "./calling/cookies.ts";
import { appUserFields } from "./features/accounts.ts";
import { endHandlers, startHandlers } from "./handlers/loading.ts";
import { withoutScripts } from "./worker/html.ts";
import { joinSite, type SiteBindings, type SiteParts } from "./worker/join-site.ts";
import { beginWork, tellFailure, tellRequest, type Work } from "./worker/log.ts";
import { protectPage } from "./worker/page.ts";
import { answerPostedForm, postedAction } from "./worker/posted-form.ts";
import { asPreview } from "./worker/preview.ts";
import { leadToOwnPages, movedTo } from "./worker/redirects.ts";

interface AppParts extends SiteParts {
  /** What `pakshi.json` says, for handlers that no request started. */
  readonly address?: string;
}

/** What Cloudflare gives to a handler. `props` are those of the binding through which it was asked. */
interface HandlerContext {
  readonly props?: SiteCaller;
}
/** A handler without a visitor. Every app has its own types for the three. */
type Handler = (event: never, env: never, context: never) => void;

// An app with DOM globals can import Cloudflare's Request. Even their header iterators differ.
interface AppRequest extends Pick<Request, "method" | "url"> {
  readonly headers: Pick<Headers, "get" | "has">;
}

interface Handlers<Incoming extends AppRequest, Env, Execution> {
  fetch(request: Incoming, env: Env, context: Execution): Promise<Response> | Response;
  readonly scheduled?: Handler;
  readonly queue?: Handler;
  readonly email?: Handler;
  readonly tail?: Handler;
  readonly trace?: Handler;
}

type Wrapped<Given, Incoming, Env, Execution> = Omit<Given, "fetch"> & {
  fetch(request: Incoming, env: Env, context: Execution): Promise<Response>;
};

/** The handlers that run without a visitor. */
const withoutRequest = ["scheduled", "queue", "email", "tail", "trace"] as const;

/** The files of `src/handlers`, which `src/pakshi.gen.ts` imports after this one and before it calls `joinApp`. */
const handlerFiles = "src/handlers";
startHandlers(handlerFiles);

/** Vite and Wrangler write it into the code. A build can have any other name for where it is made. */
const isOnline = process.env.NODE_ENV !== "development";

/** In milliseconds. So long a page of the app waits for something that it didn't ask for. */
const patience = 1500;

const isPlainPage = (response: Response) =>
  response.headers.get("Content-Type")?.includes("text/html") === true;

/** Where the pages of entries are. What an app has elsewhere is no concern of Pakshi. */
function placesOf({ collections, shop }: ReturnType<typeof joinSite>["definition"]) {
  const paths = [...Object.values(collections).map(({ path }) => path), shop?.path];
  const patterns = paths.flatMap((path) => {
    if (path === undefined) return [];
    const [begin = "", ...rest] = path.split(/\$(?!language\b)\w+/u);
    const pattern = begin
      .replaceAll(/[.*+?^{}()|[\]\\]/gu, String.raw`\$&`)
      .replaceAll("$language", "[^/]+");
    return [new RegExp(rest.length ? `^${pattern}.` : `^${pattern}$`, "iu")];
  });
  return (pathname: string) => patterns.some((pattern) => pattern.test(pathname));
}

type VisitorResult = AppUser | null | Promise<AppUser | null>;

interface Options<Env> {
  /**
   * Read your app's authenticated session, or return null for a guest. Pakshi asks at most once
   * per request. Use a stable user ID. Set emailVerified only after checking the address.
   * In defineSite, set accounts: {} and pages.signIn. When your app deletes a user, call
   * site.system.accounts.delete({ userId }) before reusing the ID.
   */
  readonly visitor: (request: Request, env: NoInfer<Env>) => VisitorResult;
}

async function readSession(read: () => VisitorResult, work: Work) {
  try {
    const user = await read();
    if (user === null) return null;
    const profile = appUserFields(user);
    const { id, email, emailVerified, name, phone } = profile;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      typeof emailVerified !== "boolean" ||
      (email !== null && (typeof email !== "string" || !isEmailAddress(email.trim()))) ||
      (name != null && typeof name !== "string") ||
      (phone != null && typeof phone !== "string")
    )
      throw authorError("visitor must return { id, email, emailVerified, name?, phone? } or null.");
    return encodeURIComponent(JSON.stringify(profile));
  } catch (error) {
    tellFailure("withPakshi could not read visitor. Nobody is signed in", work, {}, error, "warn");
    return null;
  }
}

interface AppWorker {
  /**
   * Stands around the handlers of your Worker, as in `export default withPakshi({ fetch, scheduled })`.
   * `site` works in all of them. Pakshi answers what is below `/pakshi/`, and your `fetch` everything
   * else. The wrapped `fetch` takes the Worker's request, environment and context and always returns
   * a promise.
   */
  readonly withPakshi: <Given, Env, Execution, Incoming extends AppRequest = Request>(
    handlers: Given & Handlers<Incoming, Env, Execution>,
    options?: Options<Env>,
  ) => Wrapped<Given, Incoming, Env, Execution>;
  /** Cloudflare runs the workflows of `src/handlers` through it. Export it from your Worker's file. */
  readonly Workflows: new (
    context: never,
    env: never,
  ) => { run(event: RunEvent, step: CloudflareStep): Promise<void> };
}

/**
 * Makes what `src/pakshi.gen.ts` exports. An app doesn't depend on Pakshi, so if the Runtime is down, only
 * what uses `site` may fail.
 */
export function joinApp({ address, ...parts }: AppParts): AppWorker {
  endHandlers(handlerFiles);
  const joined = joinSite(parts);
  const { ask } = joined;
  const { serverFunctions } = parts;
  const isPlace = placesOf(joined.definition);

  /** The app goes on without what Pakshi would have added to its page, also if that takes too long. */
  async function orElse<Result>(work: Work, question: () => Promise<Result>, other: Result) {
    let clock: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      const late = () => reject(authorError(`Pakshi gave no answer within ${patience} ms.`));
      clock = setTimeout(late, patience);
    });
    try {
      return await Promise.race([question(), tooLong]);
    } catch (error) {
      tellFailure("A page goes on without Pakshi", work, {}, error, "warn");
      return other;
    } finally {
      clearTimeout(clock);
    }
  }

  async function answerApp(
    request: Request,
    env: SiteBindings,
    work: Work,
    readUser: (() => Promise<string | null>) | undefined,
    app: (request: Request) => Promise<Response> | Response,
  ) {
    const context = joined.contextFor(request, env, work, readUser);
    const {
      visit: opened,
      draft,
      studio,
    } = await orElse(
      work,
      () => joined.open(request, context),
      joined.openWithoutAsking(request, context),
    );
    // Only a page of TanStack Start waits for them, and no other framework has such forms.
    const wordsAsked =
      serverFunctions === undefined
        ? {}
        : {
            wordsAsked: orElse(work, () => joined.askForWords(request, opened), {
              questions: {},
              thanks: null,
            }),
          };
    const visit: Context = { ...opened, ...wordsAsked };
    const toApp = async (one: Request) => {
      try {
        return await runIn(visit, () => app(one));
      } catch (thrown) {
        // `site` leads visitors on with a redirect of TanStack Router, which is a whole answer. No other
        // framework knows it.
        if (isRedirect(thrown)) return thrown;
        throw thrown;
      }
    };
    const action = postedAction(request, serverFunctions);
    const answered = await (action === null
      ? toApp(request)
      : answerPostedForm(request, action, visit, toApp));
    // A socket can't be copied.
    if (answered.status === 101) return answered;
    const response =
      serverFunctions === undefined ? answered : await leadToOwnPages(request, answered);
    const moved = response.status === 404 ? await findMoved(request, visit) : null;
    if (moved) return movedTo(moved);
    const finished = visit.hasNoScripts ? withoutScripts(response) : response;
    const shown =
      visit.onlyLooks && isPlainPage(finished) ? asPreview(finished, draft, studio) : finished;
    const answer = leaveCookies(visit, shown);
    visit.countPage?.(request, answer);
    return protectPage(answer, studio, visit.hasPrivateLink);
  }

  async function findMoved({ method, url }: Request, visit: Context) {
    const { origin, pathname, search } = new URL(url);
    if ((method !== "GET" && method !== "HEAD") || !isPlace(pathname)) return null;
    const moved = await orElse(
      visit.work,
      () => runIn(visit, () => ask("data.find_moved", { path: pathname + search })),
      null,
    );
    return moved === null ? null : new URL(moved, origin);
  }

  function withPakshi<Given, Env, Execution>(
    handlers: Given & Handlers<AppRequest, Env, Execution>,
    options?: Options<Env>,
  ): Wrapped<Given, AppRequest, Env, Execution> {
    const visitor = options?.visitor;
    if (joined.definition.accounts?.join === "app" && !visitor)
      throw new Error(
        "Pass visitor to withPakshi so the app can say who is signed in, or set accounts.join for Pakshi sign-in.",
      );
    if (visitor && joined.definition.accounts?.join !== "app")
      throw new Error(
        "To use visitor, set accounts: {} and pages.signIn in defineSite. Remove accounts.join, signInWith and required.",
      );
    if (!(handlers instanceof Object) || !("fetch" in handlers))
      throw new Error(
        "withPakshi needs an object with your fetch, as in withPakshi({ fetch: app.fetch }). A class that extends WorkerEntrypoint can't stand there.",
      );
    const fetch = async (
      request: Request,
      env: SiteBindings & Env,
      context: HandlerContext & Execution,
    ) => {
      const work = beginWork(requestIdOf(request), isOnline);
      const { pathname } = new URL(request.url);
      const early = joined.beforeRequest(request, pathname);
      if (early) return early;
      let user: Promise<string | null> | undefined;
      const readUser =
        visitor && env.PREVIEW === undefined
          ? () =>
              (user ??= readSession(() => {
                const context = joined.contextFor(request, env, work);
                const { visit } = joined.openWithoutAsking(request, context);
                return runIn(visit, () => visitor(request, env));
              }, work))
          : undefined;
      if (pathname.startsWith("/pakshi/"))
        return tellRequest(request, joined.definition, work, () =>
          joined.answerPakshi(request, env, work, context.props ?? {}, readUser),
        );
      return answerApp(request, env, work, readUser, (one) => handlers.fetch(one, env, context));
    };
    const others = withoutRequest.flatMap((name) => {
      const own = handlers[name];
      if (!own) return [];
      const run: Handler = (event, env, context) =>
        runIn(
          joined.contextIn(env, address ?? null, beginWork(crypto.randomUUID(), isOnline)),
          () => own.call(handlers, event, env, context),
        );
      return [[name, run] as const];
    });
    return { ...handlers, fetch, ...Object.fromEntries(others) };
  }

  class Workflows extends WorkflowEntrypoint<SiteBindings> {
    run(event: RunEvent, step: CloudflareStep) {
      return joined.runWorkflow(event, step, this.env, isOnline);
    }
  }

  return { withPakshi, Workflows };
}
