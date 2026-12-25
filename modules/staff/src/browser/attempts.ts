import { Database, Limits, networkOf, staffRefusal, type Limit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Browser } from "./browser.ts";
import { readKnownBrowser } from "./known-browser.ts";

const minutes = 15;

/**
 * Counts one attempt to prove who somebody is, and refuses it beyond the limit.
 *
 * Nobody can be kept out by others who fail on purpose, so nothing is counted for an account alone.
 * A browser that this person has used has a count of its own. Every other attempt counts for the
 * network that it comes from, once with the account and once for all accounts.
 */
export const countAttempt = Effect.fnUntraced(function* (email: string | null) {
  const { sql } = yield* Database;
  const { take, giveBack } = yield* Limits;
  const known = yield* readKnownBrowser;
  const [theirs] =
    known && email !== null
      ? yield* sql`SELECT id FROM staff_users WHERE id = ${known.userId} AND email = ${email}`.pipe(
          Effect.orDie,
        )
      : [known];
  const network = networkOf((yield* Browser).address);
  const limits: readonly Limit[] =
    known && theirs
      ? [{ name: ["staff", "browser", known.id], most: 10, minutes }]
      : [
          ...(email === null
            ? []
            : [{ name: ["staff", "network", network, email], most: 10, minutes }]),
          { name: ["staff", "network", network], most: 50, minutes },
        ];
  if (!(yield* take(limits).pipe(Effect.orDie)))
    return yield* staffRefusal("too_many", {
      en: `There were too many attempts. Wait ${minutes} minutes and try again.`,
      fr: `Il y a eu trop d'essais. Attendez ${minutes} minutes, puis réessayez.`,
    });
  return {
    /** Only what fails should count. */
    forgive: Effect.orDie(giveBack(limits)),
  };
});
