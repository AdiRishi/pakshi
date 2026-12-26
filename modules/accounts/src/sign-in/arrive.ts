import { markOf } from "@repo/definition/wire";
import type { NewCookie } from "@repo/pages";
import * as Effect from "effect/Effect";

import { endSession } from "../sessions/sessions.ts";
import type { OfBrowser } from "./browser.ts";
import { enter } from "./enter.ts";

/**
 * Lets somebody in who has a session, once the site knows about them what it needs. `cookies` are what
 * their browser keeps then.
 */
export const goFurther = Effect.fnUntraced(function* (
  { language }: Pick<OfBrowser, "language">,
  accountId: string,
  before: readonly (NewCookie | string)[] = [],
) {
  const next = yield* enter(accountId, language.tag);
  if (next !== "signed_in") return { next, cookies: before } as const;
  // The next one at this computer may be somebody else, and then nothing goes on by itself.
  const value = yield* Effect.promise(() => markOf(accountId));
  const last: NewCookie = { kept: "last", value, seconds: 400 * 86_400 };
  return { next, cookies: [...before, last] } as const;
});

/** The same for somebody for whom Better Auth has just made a session. */
export const arrive = Effect.fnUntraced(function* (
  browser: Pick<OfBrowser, "language">,
  accountId: string,
  cookies: readonly (NewCookie | string)[],
) {
  // The session that this browser had before can be that of somebody else.
  yield* endSession;
  return yield* goFurther(browser, accountId, cookies);
});
