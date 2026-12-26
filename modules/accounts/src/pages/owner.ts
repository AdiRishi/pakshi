import { Call } from "@repo/module/runtime";
import { goOn, type Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { findSignedIn, type SignedInRow } from "../people/rows.ts";
import { endSession, noSession } from "../sessions/sessions.ts";
import { accountPath, signInAddress } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";

type Answer = (
  visit: Visit,
  account: SignedInRow,
  form: FormData,
) => ReturnType<Parameters<typeof accountRoute<PageServices>>[2]>;

/**
 * Shows a page to its owner. Anybody else signs in first and comes back, to `returnTo` or else to the
 * account.
 */
export const forOwner = (
  method: "GET" | "POST",
  path: `/pakshi/${string}`,
  answer: Answer,
  returnPath?: string,
) =>
  accountRoute<PageServices>(
    method,
    path,
    Effect.fnUntraced(function* (visit, form) {
      const account = yield* Effect.orDie(findSignedIn);
      if (account) return yield* answer(visit, account, form);
      const { pages } = (yield* Call).release.definition;
      const returnTo = new URL(returnPath ?? pages.account ?? accountPath, visit.url).href;
      if (visit.framed) return yield* goOn(visit, signInAddress(returnTo));
      const signIn = new URL(pages.signIn ?? signInAddress(returnTo), visit.url);
      signIn.searchParams.set("returnTo", returnTo);
      return yield* goOn(visit, signIn.href);
    }),
  );

/** What somebody could do for good on a borrowed phone needs a sign-in as recent as this. */
const recentMinutes = 10;
export const isRecent = ({ signed_in_at }: SignedInRow) =>
  Effect.map(
    Clock.currentTimeMillis,
    (now) => now - Date.parse(signed_in_at) < recentMinutes * 60_000,
  );

/** Ends the session, and leads back to a page after another sign-in. */
export const signInAgain = Effect.fnUntraced(function* (visit: Visit, path: string) {
  yield* Effect.orDie(endSession);
  return yield* goOn(visit, signInAddress(new URL(path, visit.url).href), [noSession]);
});
