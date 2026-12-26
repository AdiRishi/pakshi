import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import { Database } from "../database/database.ts";
import { isOneOf, rowsOf } from "../database/rows.ts";
import { deriveKey, sign } from "../secrets.ts";

export interface Limit {
  /** What is counted, and whose it is. */
  readonly name: readonly string[];
  readonly most: number;
  readonly minutes: number;
}

const readCount = rowsOf(Schema.Struct({ count: Schema.Int }));

/** Counts what somebody does, to stop them when it's too often. */
export class Limits extends Context.Service<
  Limits,
  {
    /**
     * Counts one more for each limit in turn, and says whether all of them allow it. It stops at the
     * first that doesn't, so whoever is over a limit of their own doesn't use up the next one, which
     * they share with others.
     *
     * Don't take it inside a transaction that can still be refused, because that takes the count back
     * too. An operation that does this says `waits: true` and opens its transaction afterwards.
     */
    readonly take: (limits: readonly Limit[]) => Effect.Effect<boolean, SqlError>;
    /** Takes one off each count again, where only what fails should count. */
    readonly giveBack: (limits: readonly Limit[]) => Effect.Effect<void, SqlError>;
  }
>()("@repo/module/Limits") {
  static readonly layer = (secret: Redacted.Redacted) =>
    Layer.effect(
      Limits,
      Effect.gen(function* () {
        const { sql, transaction } = yield* Database;
        const secretOfThese = deriveKey(secret, "limits");
        const keyOf = (name: Limit["name"]) => sign(secretOfThese, JSON.stringify(name));
        return Limits.of({
          take: Effect.fn("Limits.take")(function* (limits) {
            const now = yield* Clock.currentTimeMillis;
            yield* sql`DELETE FROM pakshi_limits WHERE until <= ${now}`;
            for (const { name, most, minutes } of limits) {
              const [counted] = yield* readCount(sql`INSERT INTO pakshi_limits (key, count, until)
                VALUES (${keyOf(name)}, 1, ${now + minutes * 60_000})
                ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`);
              if (!counted || counted.count > most) return false;
            }
            return true;
          }, transaction),
          giveBack: Effect.fn("Limits.giveBack")(function* (limits) {
            const keys = limits.map(({ name }) => keyOf(name));
            yield* sql`UPDATE pakshi_limits SET count = count - 1
              WHERE ${isOneOf(sql, "key", keys)}`;
          }),
        });
      }),
    );
}

/** One customer of an internet provider has a whole /64 of IPv6 addresses. */
export function networkOf(address: string | null) {
  if (!address?.includes(":")) return address ?? "unknown";
  const [head = [], tail = []] = address.split("::").map((side) => (side ? side.split(":") : []));
  const zeros = Array.from({ length: Math.max(0, 8 - head.length - tail.length) }, () => "0");
  return [...head, ...zeros, ...tail].slice(0, 4).join(":");
}
