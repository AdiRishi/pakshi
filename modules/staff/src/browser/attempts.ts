import { Database, Limits, networkOf, staffRefusal, type Limit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { Browser } from "./browser.ts";
import { readKnownBrowser } from "./known-browser.ts";

const minutes = 15;

/**
 * What an attempt to prove who somebody is counts for.
 *
 * Nobody can be kept out by others who fail on purpose, so nothing is counted for an account alone.
 * A browser that this person has used has a count of its own. Every other attempt counts for the
 * network that it comes from, once with the account and once for all accounts.
 */
const limitsFor = Effect.fnUntraced(function* (email: string | null) {
  const { sql } = yield* Database;
  const known = yield* readKnownBrowser;
  const [theirs] =
    known && email !== null
      ? yield* sql`SELECT id FROM staff_users WHERE id = ${known.userId} AND email = ${email}`
      : [known];
  const network = networkOf((yield* Browser).address);
  return (
    known && theirs
      ? [{ name: ["staff", "browser", known.id], most: 10, minutes }]
      : [
          ...(email === null
            ? []
            : [{ name: ["staff", "network", network, email], most: 10, minutes }]),
          { name: ["staff", "network", network], most: 50, minutes },
        ]
  ) satisfies readonly Limit[];
});

const tooMany = () => staffRefusal("too_many", forStaff.said("tooManyAttempts", { minutes }));

/** Refuses an attempt beyond the limit, and counts nothing. */
export const refuseBeyondLimit = Effect.fnUntraced(function* (email: string) {
  const limits = yield* limitsFor(email);
  if ((yield* (yield* Limits).minutesLeft(limits)) !== null) return yield* tooMany();
});

/** Counts one attempt to prove who somebody is, and refuses it beyond the limit. */
export const countAttempt = Effect.fnUntraced(function* (email: string | null) {
  const { take, giveBack } = yield* Limits;
  const limits = yield* limitsFor(email);
  if (!(yield* take(limits))) return yield* tooMany();
  return {
    /** Only what fails should count. */
    forgive: giveBack(limits),
  };
});
