import { epochMillis } from "@repo/definition/time";
import { Call } from "@repo/module/runtime";
import { goOn, type NewCookie, type Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { findSignedIn, type SignedInRow } from "../people/rows.ts";
import { endSession, noSession } from "../sessions/sessions.ts";
import { ownSignInPage } from "../sign-in/browser.ts";
import { accountPath, signInAddress } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";

type Answer = (
  visit: Visit,
  account: SignedInRow,
  form: FormData,
) => ReturnType<Parameters<typeof accountRoute<PageServices>>[2]>;

/** Leads to the page where people sign in, and back to this path afterwards. */
const goToSignIn = Effect.fnUntraced(function* (
  visit: Visit,
  path: string,
  cookies?: readonly NewCookie[],
) {
  const returnTo = new URL(path, visit.url);
  const address = visit.framed
    ? signInAddress(returnTo.href)
    : (yield* ownSignInPage(visit, returnTo)).href;
  return yield* goOn(visit, address, cookies);
});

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
      const ownPage = visit.framed ? pages.account : undefined;
      return yield* goToSignIn(visit, returnPath ?? ownPage ?? accountPath);
    }),
  );

/** What somebody could do for good on a borrowed phone needs a sign-in as recent as this. */
const recentMinutes = 10;
/** `more` is for the second step of what somebody began in time. */
export const isRecent = ({ signed_in_at }: SignedInRow, more = 0) =>
  Effect.map(
    Clock.currentTimeMillis,
    (now) => now - epochMillis(signed_in_at) < (recentMinutes + more) * 60_000,
  );

/** Ends the session, and leads back to a page after another sign-in. */
export const signInAgain = Effect.fnUntraced(function* (visit: Visit, path: string) {
  yield* Effect.orDie(endSession);
  return yield* goToSignIn(visit, path, [noSession]);
});
