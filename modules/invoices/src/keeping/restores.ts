import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

const Restore = Schema.Struct({ id: Schema.String, takenAt: Schema.Int });

/** The times that the database went back, of which nobody has read the copies yet. */
export const newRestores = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Restore,
    execute: () => sql`SELECT id, taken_at AS takenAt FROM pakshi_restores
      WHERE restored_at > 0 AND id NOT IN (SELECT restore_id FROM invoices_read_back)`,
  });
  return yield* read();
});

export const needsReadBack = Effect.map(newRestores, ({ length }) => length > 0);
