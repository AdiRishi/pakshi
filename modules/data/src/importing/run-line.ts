import { Database, lineFor, savedWith } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { Collection } from "../schema/layout.ts";
import { wholeOf } from "../studio/thing.ts";
import { forStaff } from "../texts/staff/index.ts";

const imported = JSON.stringify(forStaff.said("log.imported"));
const published = JSON.stringify(forStaff.said("log.published"));

interface Part {
  readonly collection: Collection;
  /** Names one run of `pakshi import`, which asks many times. */
  readonly run: string;
  readonly step: "import" | "publish";
  readonly ids: readonly string[];
}

/**
 * Keeps one line of the activity log for the whole run, in the batch that saves each part of it. It
 * counts what the run has saved so far, so a part that is sent twice isn't counted twice.
 */
export const inRun = Effect.fnUntraced(function* ({ collection, run, step, ids }: Part) {
  const { sql } = yield* Database;
  const { name } = collection;
  const line = yield* lineFor({
    operation: "import.run",
    did: "data.staff.did.import.run",
    thing: wholeOf(collection),
    id: run,
  });
  const column = sql.literal(step === "import" ? "imported_in" : "published_in");
  const countOf = (its: string) =>
    sql`(SELECT count(*) FROM pakshi_imported WHERE collection = ${name} AND ${sql.literal(its)} = ${run})`;
  const statements: readonly Statement<object>[] = [
    sql`UPDATE pakshi_imported SET ${column} = ${run}
      WHERE collection = ${name} AND entry IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
    line.statement,
    sql`UPDATE pakshi_activity SET changes = (
        SELECT json_group_array(json_object('name', name, 'label', json(label), 'before', NULL, 'after', n))
        FROM (SELECT 'imported' AS name, ${imported} AS label, ${countOf("imported_in")} AS n
          UNION ALL SELECT 'published', ${published}, ${countOf("published_in")}) WHERE n > 0)
      WHERE id = ${run} AND operation = 'import.run'`,
  ];
  return savedWith(statements);
});
