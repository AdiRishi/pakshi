import { Database, type Migrations, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

type Kind = "checkout" | "charge" | "refund" | "schedule" | "mood";

/** Where the pretend bank writes things down. Each is JSON under a name. */
export interface Store {
  readonly all: (kind: Kind) => Effect.Effect<readonly string[], SqlError>;
  readonly get: (kind: Kind, id: string) => Effect.Effect<string | null, SqlError>;
  /** Keeps the first one if there is one already. */
  readonly add: (kind: Kind, id: string, value: string) => Effect.Effect<void, SqlError>;
  /** `false` if somebody else changed it in the meantime. */
  readonly change: (
    kind: Kind,
    id: string,
    was: string,
    value: string,
  ) => Effect.Effect<boolean, SqlError>;
}

export const pretendMigrations: Migrations = [
  [
    `CREATE TABLE pretend_bank (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (kind, id)) STRICT`,
  ],
];

const readValues = rowsOf(Schema.Struct({ value: Schema.String }));

export const inDatabase = Effect.map(Database, ({ sql }): Store => ({
  all: (kind) =>
    Effect.map(
      readValues(sql`SELECT value FROM pretend_bank WHERE kind = ${kind} ORDER BY rowid`),
      (rows) => rows.map(({ value }) => value),
    ),
  get: (kind, id) =>
    Effect.map(
      readValues(sql`SELECT value FROM pretend_bank WHERE kind = ${kind} AND id = ${id}`),
      ([row]) => row?.value ?? null,
    ),
  add: (kind, id, value) =>
    Effect.asVoid(sql`INSERT INTO pretend_bank (kind, id, value) VALUES (${kind}, ${id}, ${value})
      ON CONFLICT DO NOTHING`),
  change: (kind, id, was, value) =>
    Effect.map(
      sql`UPDATE pretend_bank SET value = ${value}
        WHERE kind = ${kind} AND id = ${id} AND value = ${was} RETURNING id`,
      (rows) => rows.length > 0,
    ),
}));

export function inMemory(): Store {
  const values = new Map<string, string>();
  const key = (kind: Kind, id: string) => `${kind} ${id}`;
  return {
    all: (kind) =>
      Effect.sync(() =>
        [...values].flatMap(([name, value]) => (name.startsWith(`${kind} `) ? [value] : [])),
      ),
    get: (kind, id) => Effect.sync(() => values.get(key(kind, id)) ?? null),
    add: (kind, id, value) =>
      Effect.sync(() => {
        if (!values.has(key(kind, id))) values.set(key(kind, id), value);
      }),
    change: (kind, id, was, value) =>
      Effect.sync(() => {
        if (values.get(key(kind, id)) !== was) return false;
        values.set(key(kind, id), value);
        return true;
      }),
  };
}
