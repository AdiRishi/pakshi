import type { Reader } from "@repo/definition/texts";
import { goOnParameter, isOnlyKept, isSentAfterwards } from "@repo/definition/wire";

import { readEscaped } from "../sessions/sessions.ts";
import { forVisitors } from "../texts/index.ts";

/**
 * What happens after the sign-in with a form that somebody sent before it, or `null` if none waits.
 * Somebody else may have filled it in, so the page says whose name is on it. It is deleted once this
 * browser is at `deleteAt`. `cookie` has the site's own words.
 */
export function whatWaits(returnTo: URL, cookie: string | null, language: Reader) {
  if (!returnTo.searchParams.has(goOnParameter)) return null;
  const deleteAt = new URL(returnTo);
  deleteAt.searchParams.delete(goOnParameter);
  const say = forVisitors.in(language);
  const said = readEscaped(cookie ?? "");
  const words = said.startsWith(isSentAfterwards) ? said.slice(isSentAfterwards.length) : "";
  const what = said === isOnlyKept ? say("waitsForLook") : say("isSent");
  return { says: words ? [words, what] : [what], deleteAt };
}
