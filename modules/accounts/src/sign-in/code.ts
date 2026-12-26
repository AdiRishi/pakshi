import type { Reader } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { codeEmail, strangerEmail } from "../emails.ts";
import { accountSettings, findAccountByEmail } from "../people/rows.ts";
import { Auth } from "./auth.ts";
import { codeLasts, issueCode } from "./issue-code.ts";
import { guessing } from "./limits.ts";

/** Whether somebody with this address can sign in here at all, once they have proven it. */
const mayComeIn = Effect.fnUntraced(function* (email: string) {
  const { join } = yield* accountSettings;
  return join === "anyone" || (yield* findAccountByEmail(email)) !== null;
});

/** A code for an address, and until when it works. `null` if nobody can sign in with it. */
export const codeFor = Effect.fnUntraced(function* (
  visit: Pick<Visit, "url" | "headers">,
  email: string,
) {
  return (yield* mayComeIn(email)) ? yield* issueCode(visit, { type: "sign-in", email }) : null;
});

/**
 * Sends the code. On a site for invited people, a stranger gets an email without one. The page says
 * the same to both, so it tells nobody who has an account.
 */
export const emailCode = Effect.fnUntraced(function* (visit: Visit, to: string) {
  const { name: site } = (yield* Call).release.definition;
  const made = yield* codeFor(visit, to);
  const { tell } = yield* Email;
  const reader: Reader = visit.language;
  const now = yield* Clock.currentTimeMillis;
  const until = made?.expiresAt ?? now + codeLasts;
  const sending = { to, reader, secret: { until, isAwaited: true } };
  yield* made
    ? tell(codeEmail, { site, code: made.code }, sending)
    : tell(strangerEmail, { site }, sending);
});

/**
 * Signs a browser in with a code. It can come from any browser, because somebody can ask for it on a
 * computer and read it on a phone. A code that is wrong, over or used up gets one answer, because on a
 * site for invited people a stranger's code is always wrong.
 */
export const useCode = Effect.fnUntraced(function* (visit: Visit, email: string, code: string) {
  const guess = guessing(email, (yield* Call).visitor?.address ?? null);
  const minutes = yield* guess.take;
  if (minutes !== null) return { is: "too_many", minutes } as const;
  if (!(yield* mayComeIn(email))) return { is: "wrong" } as const;
  const { ask } = yield* Auth;
  const asked = yield* ask(visit, (api, headers) =>
    api.signInEmailOTP({ body: { email, otp: code }, headers, returnHeaders: true }),
  ).pipe(Effect.catchTag("AuthRefused", () => Effect.succeed(null)));
  if (!asked) return { is: "wrong" } as const;
  yield* guess.wasRight;
  const { user } = asked.answer.response;
  const cookies = asked.answer.headers.getSetCookie();
  return { is: "right", accountId: user.id, cookies } as const;
});
