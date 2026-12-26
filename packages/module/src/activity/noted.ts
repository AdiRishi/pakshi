import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import type { Things } from "./write.ts";

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/**
 * Says which of these things have a note of staff, for a list that marks them. Whoever may see a thing
 * may read its notes.
 */
export const findNoted = Effect.fnUntraced(function* (things: Things) {
  const { kind, collection = null, ids } = things;
  const { sql } = yield* Database;
  const found = yield* readIds(sql`SELECT DISTINCT thing_id AS id FROM pakshi_notes
    WHERE kind = ${kind} AND collection IS ${collection} AND thing_id IN (${ids})`);
  const noted = new Set(found.map(({ id }) => id));
  return (id: string) => noted.has(id);
});
