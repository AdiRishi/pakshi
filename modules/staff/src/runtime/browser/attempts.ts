import { Database, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Signatures } from "../signatures.ts";
import { Browser } from "./browser.ts";
import { readKnownBrowser } from "./known-browser.ts";

interface Limit {
  /** What is counted. */
  readonly name: string;
  readonly max: number;
  readonly minutes: number;
}

const Counted = Schema.Struct({ count: Schema.Int });

/**
 * Counts one more for each limit, and says whether all of them allow it. It counts first, so that
 * many requests at the same moment can't all pass.
 */
export const spend = Effect.fnUntraced(function* (limits: readonly Limit[]) {
  const { sql } = yield* Database;
  const { sign } = yield* Signatures;
  const now = yield* Clock.currentTimeMillis;
  const allowed = yield* Effect.forEach(
    limits,
    Effect.fnUntraced(function* ({ name, max, minutes }) {
      const add = SqlSchema.findOne({
        Request: Schema.String,
        Result: Counted,
        execute: (key) => sql`INSERT INTO staff_attempts (key, count, until)
          VALUES (${key}, 1, ${now + minutes * 60_000})
          ON CONFLICT (key) DO UPDATE SET
            count = CASE WHEN until <= ${now} THEN 1 ELSE count + 1 END,
            until = CASE WHEN until <= ${now} THEN excluded.until ELSE until END
          RETURNING count`,
      });
      return (yield* add(yield* sign(name))).count <= max;
    }),
  );
  return !allowed.includes(false);
}, Effect.orDie);

const forgive = Effect.fnUntraced(function* (limits: readonly Limit[]) {
  const { sql } = yield* Database;
  const { sign } = yield* Signatures;
  const keys = yield* Effect.forEach(limits, ({ name }) => sign(name));
  yield* sql`UPDATE staff_attempts SET count = count - 1 WHERE ${sql.in("key", keys)}`;
}, Effect.orDie);

/** One customer of an internet provider has a whole /64 of IPv6 addresses. */
export function networkOf(address: string | null) {
  if (!address?.includes(":")) return address ?? "unknown";
  const [head = [], tail = []] = address.split("::").map((side) => (side ? side.split(":") : []));
  const zeros = Array.from({ length: Math.max(0, 8 - head.length - tail.length) }, () => "0");
  return [...head, ...zeros, ...tail].slice(0, 4).join(":");
}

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
      ? [{ name: `browser ${known.id}`, max: 10, minutes }]
      : [
          { name: `network ${network}`, max: 50, minutes },
          ...(email === null
            ? []
            : [{ name: `network ${network} account ${email}`, max: 10, minutes }]),
        ];
  if (!(yield* spend(limits)))
    return yield* new Refusal({
      code: "too_many",
      message: `There were too many attempts. Wait ${minutes} minutes and try again.`,
    });
  return {
    /** Only what fails should count. */
    forgive: forgive(limits),
  };
});
