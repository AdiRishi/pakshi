import { isNotFound, isRedirect } from "@tanstack/react-router";

import { currentWork } from "../calling/context.ts";
import { isRefusal } from "../refusal.ts";
import { tellFailure } from "./log.ts";

/*
 * TanStack answers with an error page, or sends the error to the browser, and tells nobody. The Vite
 * plugin puts these two around the site's own `src/router.tsx` and `src/start.ts` in a build.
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

interface Asked<Answer> {
  readonly next: () => Promise<Answer>;
  readonly serverFnMeta?: { readonly name?: string };
}

/** The global middleware for server functions that writes a line for what one of them throws. */
export async function watchFunction<Answer>({ next, serverFnMeta }: Asked<Answer>) {
  try {
    return await next();
  } catch (thrown) {
    const work = currentWork();
    const leadsOn = thrown instanceof Response || isRedirect(thrown) || isNotFound(thrown);
    const name = serverFnMeta?.name;
    // A refusal is an answer for the visitor, such as that all seats are taken.
    if (work && !leadsOn)
      tellFailure(
        "A server function failed",
        work,
        name === undefined ? {} : { handler: `function:${name}` },
        thrown,
        isRefusal(thrown) ? "warn" : "error",
      );
    throw thrown;
  }
}
