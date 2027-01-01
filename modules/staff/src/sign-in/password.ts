import type { Said } from "@repo/definition/texts";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Browser } from "../browser/browser.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hashOf } from "./made-keys.ts";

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

/** What the table keeps of a new password. It is the last one in every request that has one. */
export const newHash = Effect.gen(function* () {
  const made = (yield* Browser).madeKeys?.at(-1);
  return made ? hashOf(made) : yield* Effect.die(new Error("Nobody made a key of the password."));
});

export const endAccess = Effect.fnUntraced(function* (userId: string) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_sessions WHERE userId = ${userId}`;
  yield* sql`DELETE FROM staff_verifications WHERE value = ${userId}`;
  yield* sql`DELETE FROM staff_password_links WHERE user_id = ${userId}`;
});

/**
 * Gives somebody a new password, for a transaction. It ends every session, every link and every
 * sign-in that still waits for a code, because the old password may have opened them.
 */
export const replacePassword = Effect.fnUntraced(function* (userId: string, hash: string) {
  const { sql } = yield* Database;
  const now = new Date(yield* Clock.currentTimeMillis).toISOString();
  yield* Effect.all([
    sql`UPDATE staff_accounts SET password = ${hash}, updatedAt = ${now} WHERE userId = ${userId}`,
    endAccess(userId),
    sql`UPDATE staff_authenticators SET failedVerificationCount = 0, lockedUntil = NULL
      WHERE userId = ${userId}`,
  ]);
});
