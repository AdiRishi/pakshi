import type { AnyRoute, AnyRouter } from "@tanstack/react-router";

import { currentContext, currentWork } from "../calling/context.ts";
import { type Compare, fillHeads, pathOf, pathOfPage } from "../page/heads.ts";
import { onlyLanguages } from "../page/only-languages.ts";
import type { HandedOver } from "../page/router-in-browser.ts";
import { pageName } from "../page/visit.ts";
import { seoHead } from "../react/seo-head.ts";
import { isRefusal } from "../refusal.ts";
import { leadsOn } from "./leads-on.ts";
import { tellFailure } from "./log.ts";
import { countPage } from "./visits.ts";

/*
 * TanStack answers with an error page, or sends the error to the browser, and tells nobody. In a build,
 * the Vite plugin puts these around the site's own `src/router.tsx` and `src/start.ts`, and around the
 * place where TanStack looks up a server function.
 */

interface Route {
  readonly options: { onError?: (error: Error) => void };
}
interface Router {
  readonly routesById: { readonly [id: string]: Route };
}

const watched = new WeakSet<Route>();

/** Every request has a new router, and the routes stay the same. */
function watchRoutes({ routesById }: Router) {
  for (const [route, one] of Object.entries(routesById)) {
    if (watched.has(one)) continue;
    watched.add(one);
    const { onError } = one.options;
    one.options.onError = (error) => {
      const work = currentWork();
      if (work) tellFailure("A page failed", work, { route }, error);
      onError?.(error);
    };
  }
}

/** Writes a line for what a loader throws, or whatever else decides about a page before it is there. */
export const watchRouter =
  <One extends Router>(getRouter: () => One | Promise<One>) =>
  async () => {
    const router = await getRouter();
    watchRoutes(router);
    return router;
  };

/** Says once for each address that nobody sees what staff write there. */
const said = new Set<string>();
const sayUnused: Compare = (path, own, entry) => {
  const titleIn = ({ meta = [] }: Parameters<Compare>[1]) =>
    meta.find((tag) => tag?.title !== undefined)?.title;
  const title = titleIn(own);
  if (title === undefined || title === titleIn(entry) || said.has(path)) return;
  said.add(path);
  console.warn(
    `${path} has the title "${title}" from its route, so the title that staff write for it in Studio does nothing. Without a title in head, the page has theirs.`,
  );
};

/** What the queries of this request have read about the entry with this address. */
const find = (path: string | undefined) =>
  currentContext().heads.findLast(({ href }) => pathOf(href) === path);

/** `isApp` if the router was there before Pakshi. Its routes for languages stay as they are. */
const prepare =
  (isApp: boolean) =>
  <One extends AnyRouter>(
    getRouter: () => One | Promise<One>,
    waitUntil?: (work: Promise<void>) => void,
  ) =>
  async () => {
    const router = await getRouter();
    // An app can also ask for its router when nobody opens a page.
    if (isApp && !currentWork()) return router;
    const headOf = (path: string) => {
      const head = find(path);
      return head && seoHead(head.seo);
    };
    fillHeads(router, headOf, currentWork()?.isOnline ? undefined : sayUnused);
    const visit = currentContext();
    const { languages, timeZone, texts: own = {} } = visit.site.definition;
    if (!isApp && visit.page.split("?")[0] === "/sitemap.xml") {
      const routes: readonly AnyRoute[] = Object.values(router.routesById);
      visit.routes = routes.flatMap(({ path, fullPath, options }) =>
        path && !("server" in options && !options.component) ? [fullPath] : [],
      );
    }
    const texts = Object.fromEntries(
      Object.entries(own).map(([tag, words]) => [
        tag,
        Object.fromEntries(Object.entries(words).filter(([key]) => key.startsWith("browser."))),
      ]),
    );
    if (!isApp && languages.length > 1) onlyLanguages(router, languages);
    const { dehydrate } = router.options;
    // After the queries of the page, and before it renders.
    router.options.dehydrate = async () => {
      const context = currentContext();
      context.words = (await context.wordsAsked) ?? context.words;
      const path = pathOfPage(router.state.matches);
      const head = find(path);
      const counts = !context.onlyLooks;
      const targets = context.site.definition.analytics?.targets ?? [];
      if (counts) {
        const page = pageName(router, languages, path, head !== undefined);
        if (page) context.countPage = countPage(context, page, waitUntil);
      }
      return {
        ...(await dehydrate?.call(router.options)),
        pakshi: { isApp, site: { languages, timeZone, texts }, head, counts, targets },
      } satisfies HandedOver;
    };
    return router;
  };

/**
 * Puts what staff wrote about an entry into the head of its page, waits for what they wrote for its
 * forms, and tells the browser what its router needs. The other half is in `page/router-in-browser.ts`.
 */
export const prepareRouter = /* @__PURE__ */ prepare(false);
export const prepareRouterOfApp = /* @__PURE__ */ prepare(true);

interface Visit<Answer> {
  readonly next: () => Promise<Answer>;
  readonly handlerType: "serverFn" | "router";
}

/** The first middleware of every request. It writes a line for what a server route or another one throws. */
export async function watchRequest<Answer>({ next, handlerType }: Visit<Answer>) {
  try {
    return await next();
  } catch (thrown) {
    const work = currentWork();
    // The browser gets what a server function throws, whatever it is.
    if (!work?.isOnline || leadsOn(thrown) || handlerType === "serverFn") throw thrown;
    tellFailure("A page failed", work, {}, thrown);
    if (thrown instanceof Error) throw thrown;
    // TanStack writes it to the console by itself, and only an error can be known again there.
    const known = new Error("Something that is no error was thrown.");
    work.told.add(known);
    throw known;
  }
}

interface Access {
  readonly origin: "client" | "server";
}
type FindFunction<Found> = (id: string, access: Access) => Promise<Found>;

/**
 * Anybody can ask for a server function that isn't there, or an old tab for one of the build before.
 * TanStack would throw an error with what they wrote.
 */
export const findFunction =
  <Found>(find: FindFunction<Found>): FindFunction<Found> =>
  async (id, access) => {
    const notFound = () => new Response("Not found", { status: 404 });
    if (id in Object.prototype) throw notFound();
    try {
      return await find(id, access);
    } catch (thrown) {
      throw thrown instanceof Error && thrown.message.endsWith(id) ? notFound() : thrown;
    }
  };

interface Asked<Answer> {
  readonly next: () => Promise<Answer>;
  readonly serverFnMeta?: { readonly name?: string };
}

/** The plugin's own server functions are queries here, because an action answers with what went wrong. */
function handlerOf(name: string) {
  const [, query] = /^(.+)__page$/u.exec(name) ?? [];
  return query === undefined ? `function:${name}` : `query:${query}`;
}

/** The global middleware for server functions that writes a line for what one of them throws. */
export async function watchFunction<Answer>({ next, serverFnMeta }: Asked<Answer>) {
  try {
    return await next();
  } catch (thrown) {
    const work = currentWork();
    const name = serverFnMeta?.name;
    // A refusal is an answer for the visitor, such as that all seats are taken.
    if (work && !leadsOn(thrown))
      tellFailure(
        "A server function failed",
        work,
        name === undefined ? {} : { handler: handlerOf(name) },
        thrown,
        isRefusal(thrown) ? "warn" : "error",
      );
    throw thrown;
  }
}
