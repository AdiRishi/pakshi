import { Database, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

const aDay = 24 * 60 * 60_000;

/** Forgets everything that has ended by itself and that nobody came back for. */
export const cleanUp = Effect.gen(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const date = new Date(now).toISOString();
  yield* Effect.all([
    sql`DELETE FROM staff_successors WHERE expires <= ${now}`,
    sql`DELETE FROM staff_sessions WHERE expiresAt < ${date}`,
    sql`DELETE FROM staff_verifications WHERE expiresAt < ${date}`,
    sql`DELETE FROM staff_invitations WHERE expires_at < ${now}`,
    sql`DELETE FROM staff_password_links WHERE expires_at < ${now}`,
    sql`DELETE FROM staff_used_codes WHERE until < ${now}`,
    sql`DELETE FROM staff_module_actions WHERE expires_at <= ${now}`,
    sql`DELETE FROM pakshi_work WHERE began_at < ${now - aDay}`,
  ]);
}).pipe(transaction);
