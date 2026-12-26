import { goOnParameter } from "@repo/definition/wire";
import type { AnyRouter } from "@tanstack/react-router";

import { refreshAfterAction } from "./keep-page.ts";

/**
 * Leaves the page, and whatever waits for this goes on waiting. Somebody who comes back with the button
 * of the browser can find the page as they left it, and then it goes on.
 */
export function leaveFor(href: string) {
  location.assign(href);
  return new Promise<void>((resolve) => {
    addEventListener("pageshow", ({ persisted }) => persisted && resolve());
  });
}

/** Shows the page as it is now, or goes to another one, and is done when the new data is there. */
export async function moveOn(router: AnyRouter, goTo: string | null) {
  if (goTo === null) return refreshAfterAction(router);
  // Pakshi's own pages aren't among the routes of the site.
  if (!goTo.startsWith("/") || goTo.startsWith("/pakshi/")) return leaveFor(goTo);
  // A form that waited for the sign-in only looks for what it kept when its page is new.
  if (new URL(goTo, location.href).searchParams.has(goOnParameter)) return leaveFor(goTo);
  const began = Date.now();
  router.clearCache();
  await router.navigate({ href: goTo });
  /** A layout that both pages have, whose data is from before. */
  const isOld = ({
    routeId,
    updatedAt,
  }: {
    readonly routeId: string;
    readonly updatedAt: number;
  }) => updatedAt < began && router.routesById[routeId]?.options.loader !== undefined;
  if (router.state.matches.some(isOld)) await router.invalidate({ sync: true, filter: isOld });
}
