import { Database, hash } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

interface Limit {
  /** What is counted. */
  readonly name: readonly string[];
  readonly max: number;
  readonly minutes: number;
}

const Counted = Schema.Struct({ count: Schema.Int });

/** One customer of an internet provider has a whole /64 of IPv6 addresses. */
export function networkOf(address: string | null) {
  if (!address?.includes(":")) return address ?? "unknown";
  const [head = [], tail = []] = address.split("::").map((side) => (side ? side.split(":") : []));
  const zeros = Array.from({ length: Math.max(0, 8 - head.length - tail.length) }, () => "0");
  return [...head, ...zeros, ...tail].slice(0, 4).join(":");
}

/** Counts one more, and says whether that is allowed. Many at the same moment can't all pass. */
const spend = Effect.fnUntraced(function* ({ name, max, minutes }: Limit) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const add = SqlSchema.findOne({
    Request: Schema.String,
    Result: Counted,
    execute: (key) => sql`INSERT INTO accounts_limits (key, count, until)
      VALUES (${key}, 1, ${now + minutes * 60_000})
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN until <= ${now} THEN 1 ELSE count + 1 END,
        until = CASE WHEN until <= ${now} THEN excluded.until ELSE until END
      RETURNING count`,
  });
  return (yield* add(yield* hash(...name))).count <= max;
}, Effect.orDie);

/**
 * Asks each limit in turn and stops at the first that refuses. So whoever is over a limit of their
 * own doesn't use up the next one, which they share with others.
 */
const spendAll = Effect.fnUntraced(function* (limits: readonly Limit[]) {
  for (const limit of limits) if (!(yield* spend(limit))) return false;
  return true;
});

const day = 24 * 60;

/**
 * Whether one more code may go to an address. The limits for one network are the smallest, so one
 * place can neither fill the mailbox of somebody else nor keep them out. Three networks together
 * can: they use up the 30 codes that an address gets in a day, and then its owner gets none until
 * the next one either. Without that limit, many networks could fill the mailbox.
 */
export const mayEmail = (email: string, address: string | null) => {
  const network = networkOf(address);
  return spendAll([
    // A whole school can be behind one address.
    { name: ["network", network], max: 100, minutes: 60 },
    { name: ["network", network, email], max: 5, minutes: 15 },
    { name: ["network", network, email, "day"], max: 10, minutes: day },
    { name: ["email", email], max: 30, minutes: day },
  ]);
};

/** Whether one more sign-in with another service may start. */
export const mayGoElsewhere = (address: string | null) =>
  spend({ name: ["elsewhere", networkOf(address)], max: 200, minutes: 60 });
