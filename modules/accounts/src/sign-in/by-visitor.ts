import { write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Call, Refusal } from "@repo/module/runtime";
import { writeCookie, type NewCookie } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { CurrentAccount } from "../current-account.ts";
import { detailsAddress } from "../pages/paths.ts";
import { accountSettings, cleanEmail } from "../people/rows.ts";
import { findSession } from "../sessions/sessions.ts";
import { forVisitors } from "../texts/index.ts";
import { arrive } from "./arrive.ts";
import { addressAfter, describedBy, ownSignInPage, pathOf, type OfBrowser } from "./browser.ts";
import { progressAfter, sendCode, tooOften, useCode } from "./code.ts";
import { readCode } from "./digits.ts";
import { pendingRegistration } from "./enter.ts";
import { goToGoogle } from "./google.ts";
import { mayGoElsewhere } from "./limits.ts";
import { listPasskeys } from "./passkeys.ts";
import { forget, readProgress, remember, shortened } from "./progress.ts";
import { whatWaits } from "./waiting.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

const headersFor = ({ url }: OfBrowser, cookies: readonly (NewCookie | string)[]) =>
  cookies.map((cookie) => (typeof cookie === "string" ? cookie : writeCookie(cookie, url)));

/** What the site's own sign-in page shows. A problem and a whole address are there only once. */
export const openSignIn = Effect.fnUntraced(function* ({
  browser: described,
  signingIn,
  waiting,
  returnTo: asked,
}: Input<"open_sign_in">) {
  const browser = yield* describedBy(described);
  const { signInWith, join } = yield* accountSettings;
  const returnTo = yield* addressAfter(browser, asked);
  const progress = readProgress(signingIn);
  const seen = progress && "sentTo" in progress ? progress : null;
  const problem = progress && "problem" in progress ? progress.problem : null;
  const waits = whatWaits(returnTo, waiting, browser.language);
  const cookies = [
    ...(seen?.isNew ? [remember({ ...seen, isNew: false })] : []),
    ...(problem === null ? [] : [forget]),
  ];
  const isSignedIn = (yield* findSession) !== null;
  return {
    isSignedIn,
    details: !isSignedIn && (yield* pendingRegistration) ? detailsAddress(returnTo.href) : null,
    returnTo: pathOf(returnTo),
    sentTo: seen && (seen.isNew ? seen.sentTo : shortened(seen.sentTo)),
    notForAll: seen?.notForAll ?? null,
    problem,
    waits: waits && { says: waits.says.join(" "), deleteAt: pathOf(waits.deleteAt) },
    ways: signInWith,
    join,
    cookies: headersFor(browser, cookies),
  };
});

/** Refuses what the site's definition doesn't allow, whatever its page has a button for. */
const checkWay = Effect.fnUntraced(function* (way: "email" | "google") {
  const { signInWith } = yield* accountSettings;
  if (signInWith.includes(way)) return;
  return yield* new Refusal({
    code: "invalid",
    message: `Nobody can sign in with ${way} on this site.`,
    fix: `Add "${way}" to signInWith in accounts of defineSite.`,
  });
});

const refuseEmail = new Refusal({
  code: "invalid",
  message: "This isn't an email address.",
  says: forVisitors.said("emailWrong"),
  fields: ["email"],
});
const refuseCode = new Refusal({
  code: "invalid",
  message: "The code is wrong, over or used up.",
  says: forVisitors.said("codeWrong"),
  fields: ["code"],
});

const refuseTooMany = (what: Parameters<typeof tooOften>[0], minutes: number) =>
  new Refusal({
    code: "too_many",
    message: `This was done too often. It works again in ${minutes} minutes.`,
    says: tooOften(what, minutes),
  });

/** The browser has forgotten to whom a code went. The page then asks for an address and says so. */
const tookTooLong = ({ language }: OfBrowser) =>
  remember({ problem: write(forVisitors.said("over"), language) });

export const sendCodeTo = Effect.fnUntraced(function* ({
  browser: described,
  signingIn,
  email,
  token,
}: Input<"send_code">) {
  yield* checkWay("email");
  const browser = yield* describedBy(described);
  const last = readProgress(signingIn);
  const to = email ?? (last && "sentTo" in last ? last.sentTo : null);
  if (to === null) return { cookies: headersFor(browser, [tookTooLong(browser)]) };
  const sent = yield* sendCode(browser, { source: "email", email: to, token: token ?? "" });
  if (sent.is === "no_address") return yield* refuseEmail;
  if (sent.is === "too_many") return yield* refuseTooMany("tooMany", sent.minutes);
  // Whoever only asks for another code hasn't typed the address, so they may be somebody else.
  const progress = progressAfter(sent, browser, { isNew: email !== null });
  return { cookies: headersFor(browser, [remember(progress)]) };
});

export const checkCode = Effect.fnUntraced(function* ({
  browser: described,
  signingIn,
  code,
  returnTo: asked,
}: Input<"check_code">) {
  yield* accountSettings;
  const browser = yield* describedBy(described);
  const returnTo = yield* addressAfter(browser, asked);
  const startAgain = Effect.map(ownSignInPage(browser, returnTo), ({ href }) => ({
    to: href,
    cookies: headersFor(browser, [tookTooLong(browser)]),
  }));
  const progress = readProgress(signingIn);
  if (!progress || !("sentTo" in progress)) return yield* startAgain;

  // Anybody can write a cookie, and another spelling of an address would have limits of its own.
  const email = cleanEmail(progress.sentTo);
  const used = yield* useCode(browser, email, readCode(code));
  if (used.is === "too_many") return yield* refuseTooMany("tooManyWrong", used.minutes);
  if (used.is === "wrong") return yield* refuseCode;
  const { next, cookies } = yield* arrive(browser, used.accountId, used.cookies);
  if (next === "over") return yield* startAgain;
  return {
    to: next === "details" ? new URL(detailsAddress(returnTo.href), returnTo).href : returnTo.href,
    cookies: headersFor(browser, [...cookies, forget]),
  };
});

export const goToGoogleFrom = Effect.fnUntraced(function* ({
  browser: described,
  returnTo: asked,
}: Input<"go_to_google">) {
  yield* checkWay("google");
  const browser = yield* describedBy(described);
  if (!(yield* mayGoElsewhere((yield* Call).visitor?.address ?? null)))
    return yield* new Refusal({
      code: "too_many",
      message: "Too many sign-ins with Google began in this network.",
      says: forVisitors.said("googleFailed"),
    });
  const { href } = yield* addressAfter(browser, asked);
  const { address, cookies } = yield* Effect.orDie(goToGoogle(browser, href));
  return {
    to: address.href,
    cookies: headersFor(browser, [...cookies, remember({ isAtGoogle: true })]),
  };
});

export const ownPasskeys = Effect.fnUntraced(function* () {
  const account = yield* (yield* CurrentAccount).id;
  return account === null ? [] : yield* listPasskeys(account);
});
