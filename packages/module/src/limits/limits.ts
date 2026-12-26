import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { SqlError } from "effect/sql/SqlError";

import { Database } from "../database/database.ts";

export interface Limit {
  /** What is counted, and whose it is. */
  readonly name: readonly string[];
  readonly most: number;
  readonly minutes: number;
}

/** Counts what somebody does, to stop them when it's too often. */
export class Limits extends Context.Service<
  Limits,
  {
    /**
     * Counts one more for each limit in turn, and says whether all of them allow it. It stops at the
     * first that doesn't, so whoever is over a limit of their own doesn't use up the next one, which
     * they share with others. It counts first, so that many requests at the same moment can't all
     * pass.
     */
    readonly take: (limits: readonly Limit[]) => Effect.Effect<boolean, SqlError>;
    /** Whether one more would be too many, without counting it. */
    readonly areUsedUp: (limits: readonly Limit[]) => Effect.Effect<boolean, SqlError>;
    /** Takes one off each count again, where only what fails should count. */
    readonly giveBack: (limits: readonly Limit[]) => Effect.Effect<void, SqlError>;
  }
>()("@repo/module/Limits") {
  static readonly layer = (secret: Redacted.Redacted) =>
    Layer.effect(
      Limits,
      Effect.gen(function* () {
        const { sql, batch } = yield* Database;
        const keysOf = (limits: readonly Limit[]) =>
          Effect.promise(() => Promise.all(limits.map(({ name }) => hash(secret, name))));
        return Limits.of({
          take: Effect.fn("Limits.take")(function* (limits) {
            const now = yield* Clock.currentTimeMillis;
            const keys = yield* keysOf(limits);
            const earlier = (index: number) =>
              JSON.stringify(limits.slice(0, index).map(({ most }, place) => [keys[place], most]));
            const [, ...counted] = yield* batch([
              sql`DELETE FROM pakshi_limits WHERE until <= ${now}`,
              ...limits.map(
                ({ minutes }, index) => sql<{ count: number }>`INSERT INTO pakshi_limits
                  (key, count, until) SELECT ${keys[index]}, 1, ${now + minutes * 60_000}
                  WHERE NOT EXISTS (SELECT 1 FROM json_each(${earlier(index)}) AS earlier
                    JOIN pakshi_limits AS taken ON taken.key = earlier.value ->> 0
                    WHERE taken.count > earlier.value ->> 1)
                  ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`,
              ),
            ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
            return limits.every(({ most }, index) => {
              const [row] = counted[index] ?? [];
              return row !== undefined && row.count <= most;
            });
          }),
          areUsedUp: Effect.fn("Limits.areUsedUp")(function* (limits) {
            const now = yield* Clock.currentTimeMillis;
            const keys = yield* keysOf(limits);
            const most = JSON.stringify(limits.map((limit, place) => [keys[place], limit.most]));
            const full = yield* sql`SELECT 1 FROM json_each(${most}) AS allowed
              JOIN pakshi_limits AS taken ON taken.key = allowed.value ->> 0
              WHERE taken.until > ${now} AND taken.count >= allowed.value ->> 1 LIMIT 1`;
            return full.length > 0;
          }),
          giveBack: Effect.fn("Limits.giveBack")(function* (limits) {
            yield* sql`UPDATE pakshi_limits SET count = count - 1
              WHERE ${sql.in("key", yield* keysOf(limits))}`;
          }),
        });
      }),
    );
}

const encoder = new TextEncoder();

async function hash(secret: Redacted.Redacted, name: readonly string[]) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`pakshi limits ${Redacted.value(secret)}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify(name)));
  return new Uint8Array(signed).toHex();
}

/** One customer of an internet provider has a whole /64 of IPv6 addresses. */
export function networkOf(address: string | null) {
  if (!address?.includes(":")) return address ?? "unknown";
  const [head = [], tail = []] = address.split("::").map((side) => (side ? side.split(":") : []));
  const zeros = Array.from({ length: Math.max(0, 8 - head.length - tail.length) }, () => "0");
  return [...head, ...zeros, ...tail].slice(0, 4).join(":");
}
