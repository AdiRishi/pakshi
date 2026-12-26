import type { Reader } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call, Database } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { codeEmail, strangerEmail } from "../emails.ts";
import { accountSettings, findAccountByEmail } from "../people/rows.ts";
import { timeText } from "../sessions/sessions.ts";
import { Auth } from "./auth.ts";
import { codeMinutes } from "./digits.ts";
import { guessing } from "./limits.ts";
import { codeOf } from "./stored-code.ts";

const codeLasts = codeMinutes * 60_000;

/** Whether somebody with this address can sign in here at all, once they have proven it. */
const mayComeIn = Effect.fnUntraced(function* (email: string) {
  const { join } = yield* accountSettings;
  return join === "anyone" || (yield* findAccountByEmail(email)) !== null;
});

/**
 * A code for an address, and until when it works. `null` if nobody can sign in with it. A stranger who
 * asks for the same address doesn't end the code that is on its way, because within ten minutes
 * everybody gets the same one. After that there is a new one, so none works longer than 20.
 */
export const codeFor = Effect.fnUntraced(function* (
  visit: Pick<Visit, "url" | "headers">,
  email: string,
) {
  if (!(yield* mayComeIn(email))) return null;
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const expiresAt = now + codeLasts;
  yield* batch([
    sql`DELETE FROM accounts_codes
      WHERE ${codeOf(sql, email)} AND created_at <= ${timeText(now - codeLasts)}`,
    sql`UPDATE accounts_codes SET expires_at = ${timeText(expiresAt)} WHERE ${codeOf(sql, email)}`,
  ]);
  const { ask } = yield* Auth;
  const { answer: code } = yield* ask(visit, async (api) => {
    const asked = { email, type: "sign-in" } as const;
    const { otp } = await api.getVerificationOTP({ query: asked });
    return otp ?? api.createVerificationOTP({ body: asked });
  });
  return { code, expiresAt };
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
  const sending = { to, reader, secret: { until } };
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
