import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import type { Module } from "../module.ts";

/** The installation runs these migrations in its own database, outside every site. */
export const usageModule: Module = {
  id: "usage",
  migrations: [
    [
      `CREATE TABLE pakshi_usage (
        installation TEXT NOT NULL, project TEXT NOT NULL, organization TEXT NOT NULL,
        ownership INTEGER NOT NULL, preview TEXT NOT NULL, producer TEXT NOT NULL,
        meter TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER NOT NULL,
        version INTEGER NOT NULL, observed_at INTEGER NOT NULL, partial INTEGER NOT NULL,
        quantity INTEGER NOT NULL, peak INTEGER, byte_ms TEXT, failed_at INTEGER,
        PRIMARY KEY (installation, project, organization, ownership, preview, producer, meter, since)
      ) STRICT, WITHOUT ROWID`,
      `CREATE TABLE pakshi_usage_prices (
        meter TEXT NOT NULL, currency TEXT NOT NULL, effectiveAt INTEGER NOT NULL,
        unit TEXT NOT NULL, version TEXT NOT NULL, perUnit TEXT,
        PRIMARY KEY (meter, currency, effectiveAt), UNIQUE (meter, currency, version)
      ) STRICT, WITHOUT ROWID`,
      `CREATE TABLE pakshi_provider_observations (
        account TEXT NOT NULL, source TEXT NOT NULL, metric TEXT NOT NULL, unit TEXT NOT NULL,
        since INTEGER NOT NULL, until INTEGER NOT NULL, kind TEXT NOT NULL, currency TEXT NOT NULL,
        observedAt INTEGER NOT NULL, status TEXT NOT NULL, quantity INTEGER, amount TEXT,
        PRIMARY KEY (account, source, metric, unit, since, until, kind, currency, observedAt)
      ) STRICT, WITHOUT ROWID`,
    ],
  ],
  backup: { without: ["pakshi_usage", "pakshi_usage_prices", "pakshi_provider_observations"] },
};

export const storedReading = {
  version: Schema.Int,
  observed_at: Schema.Int,
  until: Schema.Int,
  partial: Schema.Int,
  quantity: Schema.Int,
  peak: Schema.NullOr(Schema.Int),
  byte_ms: Schema.NullOr(Schema.String),
};

const restores = rowsOf(Schema.Struct({ id: Schema.String, restored_at: Schema.Int }));
export const lastRestore = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [restore] = yield* restores(
    sql`SELECT id, restored_at FROM pakshi_restores ORDER BY rowid DESC LIMIT 1`,
  );
  return restore;
});
