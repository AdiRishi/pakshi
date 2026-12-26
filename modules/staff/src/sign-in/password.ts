import type { Said } from "@repo/definition/texts";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

const least = 12;
/** Better Auth's own limit. */
const most = 128;

/** Refuses a new password that is easy to guess or that nobody could sign in with. */
export const checkNewPassword = (password: string, field = "password") => {
  const refuse = (says: Said) => staffRefusal("invalid", says, { fields: [field] });
  if (password.length < least) return refuse(forStaff.said("password.short", { least }));
  if (password.length > most) return refuse(forStaff.said("password.long", { most }));
  return Effect.void;
};

/**
 * Gives somebody a new password, for a transaction. It ends every session, every link and every
 * sign-in that still waits for a code, because the old password may have opened them.
 */
export const replacePassword = Effect.fnUntraced(function* (userId: string, hash: string) {
  const { sql } = yield* Database;
  const now = new Date(yield* Clock.currentTimeMillis).toISOString();
  yield* Effect.all([
    sql`UPDATE staff_accounts SET password = ${hash}, updatedAt = ${now} WHERE userId = ${userId}`,
    sql`DELETE FROM staff_sessions WHERE userId = ${userId}`,
    sql`DELETE FROM staff_verifications WHERE value = ${userId}`,
    sql`DELETE FROM staff_password_links WHERE user_id = ${userId}`,
    sql`UPDATE staff_authenticators SET failedVerificationCount = 0, lockedUntil = NULL
      WHERE userId = ${userId}`,
  ]);
});
