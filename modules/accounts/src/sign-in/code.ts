import type { Said } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import { Email } from "@repo/email";
import { Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { codeEmail, strangerEmail } from "../emails.ts";
import { canSignIn, needsInvitation } from "../people/may-sign-in.ts";
import { cleanEmail, findPersonByEmail } from "../people/rows.ts";
import { forVisitors } from "../texts/index.ts";
import { Auth } from "./auth.ts";
import type { OfBrowser } from "./browser.ts";
import { codeLasts, issueCode } from "./issue-code.ts";
import { guessing, takeEmail } from "./limits.ts";

/** Whether somebody with this address can sign in here at all, once they have proven it. */
export const mayComeIn = Effect.fnUntraced(function* (email: string) {
  const person = yield* findPersonByEmail(email);
  return person ? yield* canSignIn(person) : !(yield* needsInvitation(email));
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
const emailCode = Effect.fnUntraced(function* (browser: OfBrowser, to: string) {
  const { name: site } = (yield* Call).release.definition;
  const made = yield* codeFor(browser, to);
  const { tell } = yield* Email;
  const { language: reader } = browser;
  const now = yield* Clock.currentTimeMillis;
  const until = made?.expiresAt ?? now + codeLasts;
  const sending = { to, reader, secret: { until, isAwaited: true } };
  yield* made
    ? tell(codeEmail, { site, code: made.code }, sending)
    : tell(strangerEmail, { site }, sending);
});

/** Sends a code to whatever somebody typed as their address, unless there were too many. */
export const sendCode = Effect.fnUntraced(function* (browser: OfBrowser, written: string) {
  const email = cleanEmail(written);
  if (!isEmailAddress(email)) return { is: "no_address" } as const;
  const minutes = yield* takeEmail(email, (yield* Call).visitor?.address ?? null);
  if (minutes !== null) return { is: "too_many", minutes } as const;
  yield* emailCode(browser, email).pipe(Effect.catchTag("AuthRefused", Effect.die));
  return { is: "sent", email } as const;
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
  const guess = guessing(email, (yield* Call).visitor?.address ?? null);
  const minutes = yield* guess.take;
  if (minutes !== null) return { is: "too_many", minutes } as const;
  if (!(yield* mayComeIn(email))) return { is: "wrong" } as const;
  const { ask } = yield* Auth;
  const asked = yield* ask(browser, (api, headers) =>
    api.signInEmailOTP({ body: { email, otp: code }, headers, returnHeaders: true }),
  ).pipe(Effect.catchTag("AuthRefused", () => Effect.succeed(null)));
  if (!asked) return { is: "wrong" } as const;
  yield* guess.wasRight;
  const { user } = asked.answer.response;
  const cookies = asked.answer.headers.getSetCookie();
  return { is: "right", accountId: user.id, cookies } as const;
});
