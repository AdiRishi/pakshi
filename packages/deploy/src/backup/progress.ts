import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import type { DatabaseStatement } from "../cloudflare/database.ts";
import { RestoreRefused } from "./errors.ts";
import { readSchemaSql } from "./tables.ts";

/** Runs all statements as one transaction in the new site's database, and gives the rows of each. */
export type AskDatabase<E, R> = (
  statements: readonly DatabaseStatement[],
) => Effect.Effect<readonly (readonly (readonly Schema.Json[])[])[], E, R>;

/** How much of a restore has reached the live database. It is there only while one runs. */
export const progressTable = "pakshi_restoring";

/**
 * How far the live database is with this backup: the number of the last step, or "whole". `null` for
 * an empty one. Refuses a database that has anything else in it.
 */
export const readProgress = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  backup: string,
) {
  const [found = []] = yield* ask([{ sql: readSchemaSql }]);
  const tables = found.flatMap(([type, name]) => (type === "table" ? [name] : []));
  // The command itself makes this one, to prove who it is.
  if (tables.every((name) => name === "pakshi_deployers")) return null;
  if (tables.includes(progressTable)) {
    const [[row] = []] = yield* ask([{ sql: `SELECT id, step FROM ${progressTable}` }]);
    if (row?.[0] === backup) return Number(row[1]);
    return yield* new RestoreRefused({
      reason:
        "A restore of another backup into this site didn't finish. Run that one again, or delete what is there with `pakshi destroy`.",
    });
  }
  if (tables.includes("pakshi_restores")) {
    const [[row] = []] = yield* ask([
      { sql: `SELECT 1 FROM pakshi_restores WHERE id = ? AND restored_at > 0`, params: [backup] },
    ]);
    if (row) return "whole" as const;
  }
  return yield* new RestoreRefused({
    reason:
      "This site already has a database, and a restore never overwrites one. Choose another name in pakshi.json, or delete the site and its data with `pakshi destroy`.",
  });
});
