import { restoredTable, restoringTable, readSchemaSql } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DatabaseStatement } from "../site/asking/runtime-client.ts";
import { RestoreRefused } from "./errors.ts";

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

/** A complete copy still waits for the restore command to check the source before launch. */
export const checkRestoreLaunch = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  backup?: string,
) {
  const [[pending] = []] = yield* ask([
    { sql: "SELECT 1 FROM sqlite_schema WHERE name = ?", params: [restoredTable] },
  ]);
  if (!pending) return;
  if (backup === undefined)
    return yield* new RestoreRefused({
      reason:
        "This site has data from an unfinished restore. Run `npx pakshi restore` again with the same folder to check the original site before going online.",
    });
  yield* readProgress(ask, backup);
});

/** Reads rows whose columns are known. Anything else is a mistake of ours. */
export const readAs = <Row>(row: Schema.Codec<Row, unknown>) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(row));
  return (rows: readonly (readonly Schema.Json[])[] = []) => Effect.orDie(decode(rows));
};
