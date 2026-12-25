import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { SqlError } from "effect/sql/SqlError";

import { Database } from "../database/database.ts";
import type { Migrations } from "../database/migrations.ts";
import type { Module } from "../module.ts";

const migrations: Migrations = [
  [
    /* What is counted is stored as a keyed hash, because it names people and their networks. */
    `CREATE TABLE pakshi_limits (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX pakshi_limits_until ON pakshi_limits (until)`,
  ],
];
export const limitsModule: Module = { id: "limits", migrations };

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
     * Counts one more for each of these, and says whether all of them still allow it. It counts
     * first, so that many requests at the same moment can't all pass.
     */
    readonly take: (limits: readonly Limit[]) => Effect.Effect<boolean, SqlError>;
  }
>()("@repo/runtime/Limits") {
  static readonly layer = (secret: Redacted.Redacted) =>
    Layer.effect(
      Limits,
      Effect.gen(function* () {
        const { sql, batch } = yield* Database;
        return Limits.of({
          take: Effect.fn("Limits.take")(function* (limits) {
            const now = yield* Clock.currentTimeMillis;
            const keys = yield* Effect.promise(() =>
              Promise.all(limits.map(({ name }) => hash(secret, name))),
            );
            const counted = yield* batch([
              sql`DELETE FROM pakshi_limits WHERE until <= ${now}`,
              ...limits.map(
                ({ minutes }, index) => sql<{ count: number }>`INSERT INTO pakshi_limits
                  (key, count, until) VALUES (${keys[index]}, 1, ${now + minutes * 60_000})
                  ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`,
              ),
            ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
            const [, ...counts] = counted;
            return limits.every(({ most }, index) => {
              const [row] = counts[index] ?? [];
              return row !== undefined && row.count <= most;
            });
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
