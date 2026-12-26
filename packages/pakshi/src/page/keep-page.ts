import {
  type AnyRoute,
  type AnyRouteMatch,
  type AnyRouter,
  isNotFound,
  isRedirect,
} from "@tanstack/react-router";

import { readAgain } from "./on-this-page.ts";

/** What TanStack Router gives to a loader, as far as this needs it. */
interface Asked {
  readonly route: { readonly id: string };
  readonly params: object;
  readonly deps?: object;
}
type Loader = (asked: Asked) => AnyRouteMatch["loaderData"];

/** The refresh that runs now. Everything else that a page loads shows its error as always. */
let refreshing: { hasFailed: boolean } | null = null;

const kept = new WeakSet<Loader>();

/** Lets a loader give what the page shows already, if it fails while the page refreshes itself. */
export function keepPage(router: AnyRouter) {
  const shownBy = ({ route, params, deps }: Asked) =>
    router.state.matches.find(
      (match) =>
        match.routeId === route.id &&
        match.status === "success" &&
        JSON.stringify(match.params) === JSON.stringify(params) &&
        JSON.stringify(match.loaderDeps) === JSON.stringify(deps),
    );

  const keep = (own: Loader): Loader => {
    if (kept.has(own)) return own;
    const loader: Loader = async (asked) => {
      const now = refreshing;
      try {
        return await own(asked);
      } catch (error) {
        const shown = now && !isRedirect(error) && !isNotFound(error) && shownBy(asked);
        if (!shown) throw error;
        now.hasFailed = true;
        return shown.loaderData;
      }
    };
    kept.add(loader);
    return loader;
  };

  const keepAll = () => {
    const routes: readonly AnyRoute[] = Object.values(router.routesById);
    for (const { options } of routes) {
      const { loader } = options;
      if (typeof loader === "function") options.loader = keep(loader);
      else if (loader) options.loader = { ...loader, handler: keep(loader.handler) };
    }
  };
  keepAll();
  // `vite dev` gives a route new options when its file is saved.
  router.subscribe("onBeforeLoad", keepAll);
}

/** Reads everything on the page again, and says whether all of it came. */
export async function refreshPage(router: AnyRouter) {
  const own = { hasFailed: false };
  refreshing = own;
  try {
    await router.invalidate({ sync: true });
  } finally {
    if (refreshing === own) refreshing = null;
  }
  const isRead = await readAgain();
  return isRead && !own.hasFailed;
}
