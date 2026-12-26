import { languageInAddress } from "@repo/definition/texts";
import type { AnyRouter } from "@tanstack/react-router";

import { readAgain } from "./on-this-page.ts";

/**
 * Reads everything again when somebody goes to a page in another language. That is a layout which both
 * pages have, and what the browser loaded before the click, because a query asks in the language of the
 * page where the visitor is or goes to.
 */
export function followLanguage(router: AnyRouter, languages: readonly string[]) {
  if (languages.length === 1) return;
  const languageOf = ({ pathname, searchStr }: AnyRouter["latestLocation"]) =>
    languageInAddress({ pathname, search: searchStr }, languages);
  let current = languageOf(router.latestLocation);
  router.subscribe("onBeforeNavigate", ({ toLocation }) => {
    const next = languageOf(toLocation);
    if (next === current) return;
    current = next;
    router.invalidate({ sync: true }).then(readAgain).catch(console.error);
  });
}
