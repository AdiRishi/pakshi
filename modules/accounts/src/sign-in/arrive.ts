import { markOf } from "@repo/definition/wire";
import { Call, measure } from "@repo/module/runtime";
import type { NewCookie } from "@repo/pages";
import * as Effect from "effect/Effect";

import { replaceSession } from "../sessions/sessions.ts";
import type { OfBrowser } from "./browser.ts";
import { enter, type SignIn } from "./enter.ts";
import { rememberPlaces } from "./places.ts";

/** The ID by which a page of Pakshi knows this browser again. */
export const guestCookie = (guest: string): NewCookie => ({
  kept: "guest",
  value: guest,
  seconds: 365 * 86_400,
});

/**
 * Lets somebody in who has a session, once the site knows about them what it needs. `cookies` are what
 * their browser keeps then.
 */
export const goFurther = Effect.fnUntraced(function* (
  { language }: Pick<OfBrowser, "language">,
  attempt: SignIn,
  before: readonly (NewCookie | string)[] = [],
) {
  const { id: accountId } = attempt;
  const next = yield* enter(attempt, language.tag);
  if (next !== "signed_in") return { next, cookies: before } as const;
  yield* measure({ kind: "account.signed_in", account: accountId });
  // The next one at this computer may be somebody else, and then nothing goes on by itself.
  const value = yield* Effect.promise(() => markOf(accountId));
  const last: NewCookie = { kept: "last", value, seconds: 400 * 86_400 };
  const { visitor, rememberGuest } = yield* Call;
  // A page of the site has its own way to give the browser this ID.
  rememberGuest();
  const guest = visitor?.guest ?? crypto.randomUUID();
  yield* rememberPlaces(accountId, guest);
  const own: readonly NewCookie[] = visitor?.guest ? [] : [guestCookie(guest)];
  return { next, cookies: [...before, last, ...own] } as const;
});

/** The same for somebody for whom Better Auth has just made a session. */
export const arrive = Effect.fnUntraced(function* (
  browser: Pick<OfBrowser, "language">,
  accountId: string,
  cookies: readonly (NewCookie | string)[],
) {
  // The session that this browser had before can be that of somebody else.
  yield* replaceSession;
  return yield* goFurther(browser, { kind: "verified", id: accountId }, cookies);
});
