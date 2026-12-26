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

/** Hears whether the page shows what is from before, because it couldn't be read again. */
const listeners = new Set<(isOld: boolean) => void>();
export function onAge(listener: (isOld: boolean) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

async function readPage(router: AnyRouter) {
  const own = { hasFailed: false };
  const { href } = router.latestLocation;
  refreshing = own;
  try {
    await router.invalidate({ sync: true });
  } finally {
    if (refreshing === own) refreshing = null;
  }
  // A loader has led somewhere else, such as to the sign-in, and nobody sees this page any more.
  if (router.latestLocation.href !== href) return true;
  const isRead = await readAgain();
  return isRead && !own.hasFailed;
}

/**
 * Reads everything on the page again, and says whether all of it came. If not, the page stays as it is
 * and `onAge` hears of it.
 */
export async function refreshPage(router: AnyRouter) {
  const isFresh = await readPage(router);
  for (const listener of listeners) listener(!isFresh);
  return isFresh;
}

/** In milliseconds, after an action whose answer came and whose page didn't. */
const pauses = [2_000, 4_000, 8_000, 16_000, 32_000];

/**
 * The same after an action. A lost request doesn't mean that the action failed, so the page stays, and
 * tries by itself to show what is there now.
 */
export async function refreshAfterAction(router: AnyRouter) {
  if (await refreshPage(router)) return;
  const { href } = router.latestLocation;
  const goOn = async () => {
    for (const pause of pauses) {
      await new Promise((resolve) => setTimeout(resolve, pause));
      if (router.latestLocation.href !== href || (await refreshPage(router))) return;
    }
  };
  goOn().catch(console.error);
}
