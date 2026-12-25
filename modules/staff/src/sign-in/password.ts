import { Database, staffRefusal, type Words } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

const least = 12;
/** Better Auth's own limit. */
const most = 128;

/** Refuses a new password that is easy to guess or that nobody could sign in with. */
export const checkNewPassword = (password: string, field = "password") => {
  const refuse = (words: Words) => staffRefusal("invalid", words, { fields: [field] });
  if (password.length < least)
    return refuse({
      en: `Use at least ${least} characters.`,
      fr: `Utilisez au moins ${least} caractères.`,
    });
  if (password.length > most)
    return refuse({
      en: `Use at most ${most} characters.`,
      fr: `Utilisez ${most} caractères au plus.`,
    });
  return Effect.void;
};

/**
 * Statements that give somebody a new password. They end every session except `keep`, every link and
 * every sign-in that still waits for a code, because the old password may have opened them.
 */
export const replacePassword = Effect.fnUntraced(function* (
  userId: string,
  hash: string,
  keep: string | null,
) {
  const { sql } = yield* Database;
  const now = new Date(yield* Clock.currentTimeMillis).toISOString();
  return [
    sql`UPDATE staff_accounts SET password = ${hash}, updatedAt = ${now} WHERE userId = ${userId}`,
    sql`DELETE FROM staff_sessions WHERE userId = ${userId} AND token IS NOT ${keep}`,
    sql`DELETE FROM staff_verifications WHERE value = ${userId}`,
    sql`DELETE FROM staff_password_links WHERE user_id = ${userId}`,
    sql`UPDATE staff_authenticators SET failedVerificationCount = 0, lockedUntil = NULL
      WHERE userId = ${userId}`,
  ] as const;
});
