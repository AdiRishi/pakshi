import { Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** Deletes what ran out: sessions, sign-ins that nobody finished, and counts. */
export const tidy = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* batch([
    sql`DELETE FROM accounts_sessions WHERE expires_at <= ${now}`,
    sql`DELETE FROM accounts_sign_ins WHERE expires_at <= ${now}`,
    sql`DELETE FROM accounts_limits WHERE until <= ${now}`,
  ]);
});
