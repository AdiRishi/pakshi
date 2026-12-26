import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { timeText } from "./sessions/sessions.ts";

const day = 86_400_000;

/**
 * Deletes what ran out: sessions, codes, and whoever proved an address and never told the site about
 * themselves. Nothing belongs to those yet.
 */
export const tidy = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* batch([
    sql`DELETE FROM accounts_sessions WHERE expires_at <= ${timeText(now)}`,
    sql`DELETE FROM accounts_codes WHERE expires_at <= ${timeText(now)}`,
    sql`DELETE FROM accounts WHERE unfinished_since <= ${now - day}`,
  ]);
});
