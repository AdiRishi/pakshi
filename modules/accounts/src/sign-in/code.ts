import { type Said, write } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import { emailAction } from "@repo/definition/wire";
import { Email } from "@repo/email";
import { job } from "@repo/module/contract";
import {
  Call,
  Jobs,
  readerFor,
  tellSoon,
  verifySubmission,
  recordVerification,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { codeEmail, strangerEmail } from "../emails.ts";
import { canCome, canSignIn } from "../people/may-sign-in.ts";
import { cleanEmail, findPersonByEmail } from "../people/rows.ts";
import { timeText } from "../sessions/sessions.ts";
import { forVisitors } from "../texts/index.ts";
import { Auth } from "./auth.ts";
import type { OfBrowser } from "./browser.ts";
import { codeLasts, issueCode } from "./issue-code.ts";
import { codesFor, guessing, takeOfAccount } from "./limits.ts";
import { closeCodes, findClosed, minutesUntilNetwork, openCode, takeOfHost } from "./open-codes.ts";
import { isKnownHere } from "./places.ts";

/** Whether somebody with this address can sign in here at all, once they have proven it. */
export const mayComeIn = Effect.fnUntraced(function* (email: string) {
  const person = yield* findPersonByEmail(email);
  return person ? yield* canSignIn(person) : yield* canCome(email);
});

/** A code for an address, and until when it works. `null` if nobody can sign in with it. */
export const codeFor = Effect.fnUntraced(function* (
  browser: Pick<OfBrowser, "url" | "headers">,
  email: string,
) {
  return (yield* mayComeIn(email)) ? yield* issueCode(browser, { type: "sign-in", email }) : null;
});

/**
 * Sends the code. On a site for invited people, a stranger gets an email without one. The page says
 * the same to both, so it tells nobody who has an account.
 */
const emailCode = Effect.fnUntraced(
  function* (browser: OfBrowser, to: string, { isAwaited }: { readonly isAwaited: boolean }) {
    const { name: site } = (yield* Call).release.definition;
    const made = yield* codeFor(browser, to);
    const { tell } = yield* Email;
    const { language: reader } = browser;
    const now = yield* Clock.currentTimeMillis;
    const until = made?.expiresAt ?? now + codeLasts;
    const sending = { to, reader, secret: { until, isAwaited } };
    yield* made
      ? tell(codeEmail, { site, code: made.code }, sending)
      : tell(strangerEmail, { site }, sending);
  },
  Effect.catchTag("AuthRefused", Effect.die),
);

/** `mayGet` was decided before, and only this job knows it. With `isScarce`, an account gets few of them. */
export const lateCodeJob = job("accounts.late_code", {
  email: Schema.String,
  origin: Schema.String,
  language: Schema.String,
  mayGet: Schema.Boolean,
  isScarce: Schema.Boolean,
  isKnownHere: Schema.Boolean,
});
export const sendLateCode = Effect.fnUntraced(function* ({
  email,
  origin,
  language,
  mayGet,
  isScarce,
  isKnownHere: isKnown,
}: typeof lateCodeJob.payloadSchema.Type) {
  if (!mayGet) return;
  if (isScarce && (yield* takeOfAccount(email, { isKnownHere: isKnown })) !== null) return;
  const browser = {
    url: new URL(origin),
    headers: new Headers(),
    language: yield* readerFor(language),
  };
  yield* emailCode(browser, email, { isAwaited: false });
});

const oneDay = 86_400_000;

export type CodeRequest =
  | { readonly source: "email"; readonly email: string; readonly token: string }
  | { readonly source: "google"; readonly email: string };

/**
 * Sends a code to the requested address or the address Google returned, subject to the same limits.
 *
 * Strangers can use up what an address gets in a day, or what the whole site does. Then only those get one
 * who have signed in from here before, or who have an account. `notForAll` says so, and it is the same for
 * every address. A job sends the code afterwards or leaves it, so the answer takes as long in both cases.
 */
export const sendCode = Effect.fnUntraced(function* (browser: OfBrowser, request: CodeRequest) {
  const email = cleanEmail(request.email);
  if (!isEmailAddress(email)) return { is: "no_address" } as const;
  const { visitor, rememberGuest } = yield* Call;
  // Otherwise their browser is another one when they come back.
  rememberGuest();
  const guest = visitor?.guest ?? crypto.randomUUID();
  const person = yield* findPersonByEmail(email);
  const known = yield* isKnownHere(person?.id ?? null);
  const from = { address: visitor?.address ?? null, browser: known.inBrowser ? guest : null };
  const codes = codesFor(email, from);
  // What others in a network leave open doesn't stop somebody in a browser where they have signed in.
  const ofNetwork = known.inBrowser ? null : yield* minutesUntilNetwork;
  const closed = yield* findClosed(known);
  const tooMany = ofNetwork ?? (yield* closed === null ? codes.takeFromHere : codes.takeLate);
  // Only the OAuth callback supplies a Google address. Public sends and resends always use email.
  const protectedCode = request.source === "email" && (yield* Call).release.definition.turnstile;
  if (tooMany !== null) {
    if (protectedCode) yield* recordVerification("email", "limited");
    return { is: "too_many", minutes: tooMany } as const;
  }
  if (protectedCode)
    yield* verifySubmission("email", {
      hostname: browser.url.hostname,
      action: emailAction,
      token: request.token,
    });
  const ofAddress = closed === null ? yield* codes.takeFromAll : null;
  const ofSite = closed ?? (ofAddress === null ? yield* openCode(email, guest) : null);
  const sent = { is: "sent", email, newGuest: visitor?.guest ? null : guest } as const;
  if (ofAddress === null && ofSite === null) {
    yield* emailCode(browser, email, { isAwaited: true });
    return { ...sent, notForAll: null };
  }
  const hasAccount = person !== null && person.may_sign_in && (yield* canSignIn(person));
  const before = timeText((yield* Clock.currentTimeMillis) - oneDay);
  const isOld = person !== null && person.created_at < before;
  const fromKnown =
    ofSite === null && known.here && (yield* codes.takeFromKnown) === null && (yield* takeOfHost);
  const [mayGet, who, minutes] =
    ofSite === null
      ? ([fromKnown, "onlyFromHere", ofAddress ?? 0] as const)
      : ofSite.notFor === "strangers"
        ? ([hasAccount, "onlyAccounts", ofSite.minutes] as const)
        : ([hasAccount && isOld, "onlyOldAccounts", ofSite.minutes] as const);
  if (ofSite !== null) yield* tellSoon;
  // It has the places of the codes that somebody waits for, so no letter comes before it.
  yield* (yield* Jobs).saveSecret(
    lateCodeJob,
    {
      email,
      origin: browser.url.origin,
      language: browser.language.tag,
      mayGet,
      isScarce: ofSite !== null,
      isKnownHere: known.here,
    },
    {},
  );
  return {
    ...sent,
    notForAll: [
      forVisitors.said(who),
      minutes > 60
        ? forVisitors.said("elseHours", { count: Math.ceil(minutes / 60) })
        : forVisitors.said("elseMinutes", { count: minutes }),
    ] satisfies Said,
  };
});

/** What the browser keeps while somebody looks for the code. */
export const progressAfter = (
  { email, notForAll }: Extract<Effect.Success<ReturnType<typeof sendCode>>, { is: "sent" }>,
  { language }: OfBrowser,
  { isNew }: { readonly isNew: boolean },
) => ({
  sentTo: email,
  isNew,
  ...(notForAll && { notForAll: write(notForAll, language) }),
});

/** Says what somebody did too often, and when they can go on. */
export const tooOften = (
  what: "tooMany" | "tooManyWrong" | "passkeyTooOften",
  minutes: number,
): Said => [
  forVisitors.said(what),
  minutes > 60
    ? forVisitors.said("waitHours", { count: Math.ceil(minutes / 60) })
    : forVisitors.said("wait", { count: minutes }),
];

/**
 * Signs a browser in with a code. It can come from any browser, because somebody can ask for it on a
 * computer and read it on a phone. A code that is wrong, over or used up gets one answer, because on a
 * site for invited people a stranger's code is always wrong.
 */
export const useCode = Effect.fnUntraced(function* (
  browser: OfBrowser,
  email: string,
  code: string,
) {
  const { visitor } = yield* Call;
  const known = yield* isKnownHere((yield* findPersonByEmail(email))?.id ?? null);
  const inBrowser = known.inBrowser ? (visitor?.guest ?? null) : null;
  const guess = guessing(email, { address: visitor?.address ?? null, browser: inBrowser });
  const here = yield* guess.takeFromHere;
  if (here !== null) return { is: "too_many", minutes: here } as const;
  // Strangers can use up these. Whoever has signed in from here before still gets in with the right code.
  const everywhere = yield* guess.takeFromAll;
  if (everywhere !== null && !known.here) return { is: "too_many", minutes: everywhere } as const;
  const wrong =
    everywhere === null
      ? ({ is: "wrong" } as const)
      : ({ is: "too_many", minutes: everywhere } as const);
  if (!(yield* mayComeIn(email))) return wrong;
  const { ask } = yield* Auth;
  const asked = yield* ask(browser, (api, headers) =>
    api.signInEmailOTP({ body: { email, otp: code }, headers, returnHeaders: true }),
  ).pipe(Effect.catchTag("AuthRefused", () => Effect.succeed(null)));
  if (!asked) return wrong;
  yield* guess.wasRight({ countedForAll: everywhere === null });
  yield* closeCodes(email);
  const { user } = asked.answer.response;
  const cookies = asked.answer.headers.getSetCookie();
  return { is: "right", accountId: user.id, cookies } as const;
});
