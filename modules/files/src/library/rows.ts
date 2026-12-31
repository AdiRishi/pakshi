import { Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Medium, Sight } from "../contract/index.ts";
import { Files } from "../files.ts";
import { Addresses } from "../serving/addresses.ts";
import { restorable } from "../storing/clean-up.ts";
import { columnsOf, contents, Stored } from "../storing/stored.ts";
import { forStaff } from "../texts/staff/index.ts";

export const Row = Schema.Struct({
  ...Stored.fields,
  added_at: Schema.Int,
  is_used: Schema.BooleanFromBit,
});

/** Something needs it. An earlier version of a page doesn't. */
export const isUsed = `EXISTS (SELECT 1 FROM files_used u WHERE u.file_id = f.id AND NOT u.is_weak)`;
/** Of a `Row`, where the table of files is `f`. */
export const columns = `f.id, f.added_at, ${isUsed} AS is_used, ${columnsOf("f")}`;

const isIn = (table: string) => `EXISTS (SELECT 1 FROM ${table} u WHERE u.file_id = f.id
  AND u.collection IN (SELECT value FROM json_each(?)))`;
const [used, had] = [isIn("files_used"), isIn("files_had")];
const isSeen = `(${used} OR (NOT ${used} AND (${had} OR NOT ${had})))`;
/** The condition for what somebody may see, with its values. */
export const seenBy = ({ theirs, others }: Sight) => {
  const each = [JSON.stringify(theirs), JSON.stringify(others)];
  return { text: isSeen, values: [...each, ...each] };
};
const everything = { text: "1", values: [] };

const readRows = rowsOf(Row);
export const findRows = Effect.fnUntraced(function* (ids: readonly string[], sight?: Sight) {
  const { sql } = yield* Database;
  const seen = sight ? seenBy(sight) : everything;
  return yield* readRows(
    sql.unsafe(
      `SELECT ${columns} FROM files f WHERE f.id IN (SELECT value FROM json_each(?))
        AND f.in_library AND ${seen.text}`,
      [JSON.stringify(ids), ...seen.values],
    ),
  );
});

/** Finds a file of the library, or refuses. Without a sight, whoever asks has checked it. */
export const findRow = Effect.fnUntraced(function* (id: string, sight?: Sight) {
  const [row] = yield* findRows([id], sight);
  return row ?? (yield* staffRefusal("not_found", forStaff.said("media.gone")));
});

const readFormer = rowsOf(Schema.Struct({ ...contents, replaced_at: Schema.Int }));
/** What a file was, the latest first. */
export const findFormer = Effect.fnUntraced(function* (id: string) {
  if ((yield* (yield* Files).hiddenFromStaff([id], { former: true })).has(id)) return [];
  const { sql } = yield* Database;
  return yield* readFormer(sql`SELECT ${sql.literal(columnsOf("f"))}, replaced_at
    FROM files_former f WHERE file_id = ${id} AND ${yield* restorable(sql)}
    ORDER BY replaced_at DESC, object`);
});

/** Shows rows as everybody else knows them. */
export const showing = Effect.map(
  Addresses,
  (addresses) =>
    ({ id, name, type, bytes, width, height, alt, ...row }: typeof Row.Type): Medium => ({
      id,
      url: addresses.makePublic({ public_id: row.public_id, name }),
      name,
      type,
      bytes,
      width,
      height,
      alt,
      focus: { x: row.focus_x, y: row.focus_y },
      addedAt: row.added_at,
      isUsed: row.is_used,
    }),
);
