import { restoringTable } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DatabaseStatement } from "../site/asking/runtime-client.ts";
import { RestoreRefused } from "./errors.ts";
import { readSchemaSql } from "./tables.ts";

/** Runs all statements as one transaction in the new site's database, and gives the rows of each. */
export type AskDatabase<E, R> = (
  statements: readonly DatabaseStatement[],
) => Effect.Effect<readonly (readonly (readonly Schema.Json[])[])[], E, R>;

/**
 * How far the live database is with this backup: empty, partly filled through a step, or whole.
 * Refuses a database that has anything else in it.
 */
export const readProgress = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  backup: string,
) {
  const [found = []] = yield* ask([{ sql: readSchemaSql }]);
  const tables = found.flatMap(([type, name]) => (type === "table" ? [name] : []));
  if (tables.length === 0) return { kind: "empty" } as const;
  if (tables.includes(restoringTable)) {
    const [[row] = []] = yield* ask([{ sql: `SELECT id, step FROM ${restoringTable}` }]);
    if (row?.[0] === backup) return { kind: "loading", step: Number(row[1]) } as const;
    return yield* new RestoreRefused({
      reason:
        "A restore of another backup into this site didn't finish. Run that one again, or delete what is there with `npx pakshi destroy`.",
    });
  }
  if (tables.includes("pakshi_restores")) {
    const [[row] = []] = yield* ask([
      { sql: `SELECT 1 FROM pakshi_restores WHERE id = ? AND restored_at > 0`, params: [backup] },
    ]);
    if (row) return { kind: "whole" } as const;
  }
  return yield* new RestoreRefused({
    reason:
      "This site already has a database, and a restore never overwrites one. Choose another name in pakshi.json, or delete the site and its data with `npx pakshi destroy`.",
  });
});

/** Reads rows whose columns are known. Anything else is a mistake of ours. */
export const readAs = <Row>(row: Schema.Codec<Row, unknown>) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(row));
  return (rows: readonly (readonly Schema.Json[])[] = []) => Effect.orDie(decode(rows));
};
