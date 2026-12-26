import { Database } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { timeText } from "../sessions/sessions.ts";
import { Auth } from "./auth.ts";
import { codeMinutes } from "./digits.ts";
import { type CodeFor, codeOf } from "./stored-code.ts";

export const codeLasts = codeMinutes * 60_000;

/**
 * A code, and until when it works. Within ten minutes everybody gets the same one, so a stranger who
 * asks for the same address doesn't end the code that is on its way. After that there is a new one, so
 * none works longer than 20.
 */
export const issueCode = Effect.fnUntraced(function* (
  visit: Pick<Visit, "url" | "headers">,
  what: CodeFor,
) {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const expiresAt = now + codeLasts;
  yield* batch([
    sql`DELETE FROM accounts_codes
      WHERE ${codeOf(sql, what)} AND created_at <= ${timeText(now - codeLasts)}`,
    sql`UPDATE accounts_codes SET expires_at = ${timeText(expiresAt)} WHERE ${codeOf(sql, what)}`,
  ]);
  const { ask } = yield* Auth;
  const { answer: code } = yield* ask(visit, async (api) => {
    const { otp } = await api.getVerificationOTP({ query: what });
    return otp ?? api.createVerificationOTP({ body: what });
  });
  return { code, expiresAt };
});
