import { keepObjects } from "@repo/definition/hosting";
import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, Jobs, rowsOf, staffRefusal, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { files } from "../contract/index.ts";
import { Files } from "../files.ts";
import { cleanName } from "../storing/checks.ts";
import { cleanUpJob } from "../storing/clean-up.ts";
import { foldedFile } from "../storing/folded.ts";
import { forgetFiles, isUnused } from "../storing/forget.ts";
import { contents, Stored } from "../storing/stored.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findFormer, findRow, seenBy } from "./rows.ts";

type Input<Name extends keyof typeof files.operations> = InputOf<typeof files, Name>;
type Contents = Omit<typeof Stored.Type, "id">;

const columns = Object.keys(contents).join(", ");
const readStored = rowsOf(Stored);
const readAny = rowsOf(Schema.Struct({ id: Schema.String }));

const saidIn = (alt: Contents["alt"]) =>
  Object.fromEntries(Object.entries(alt).filter(([, words]) => words.trim()));

/** After any change of them, because a trigger forgets what was folded before. */
const fold = Effect.fnUntraced(function* (id: string, file: Pick<Contents, "name" | "alt">) {
  const { sql } = yield* Database;
  yield* sql`UPDATE files SET folded = ${foldedFile(file)} WHERE id = ${id}`;
});

export const change = Effect.fn("files.change")(function* ({
  id,
  name,
  alt,
  focus,
}: Input<"change">) {
  const { sql } = yield* Database;
  yield* findRow(id);
  const next = { name: cleanName(name), alt: saidIn(alt) };
  yield* sql`UPDATE files SET name = ${next.name}, alt = ${JSON.stringify(next.alt)},
    focus_x = ${focus.x}, focus_y = ${focus.y} WHERE id = ${id}`;
  yield* fold(id, next);
});

/**
 * What the file is now becomes the former one, and it gets these bytes, address and name. `taken`
 * removes them from where they were, because no two files have the same address.
 */
const exchange = Effect.fnUntraced(function* (
  id: string,
  next: Contents,
  taken: Statement<object>,
) {
  const { sql } = yield* Database;
  const former = sql.literal(columns);
  yield* sql`INSERT INTO files_moved (public_id, file_id) SELECT public_id, id FROM files
    WHERE id = ${id} ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO files_former (${former}, file_id, replaced_at)
    SELECT ${former}, id, ${yield* Clock.currentTimeMillis} FROM files WHERE id = ${id}`;
  yield* taken;
  const alt = saidIn(next.alt);
  yield* sql`UPDATE files SET ${sql.update({ ...next, alt: JSON.stringify(alt) })}
    WHERE id = ${id}`;
  yield* fold(id, { name: next.name, alt });
  yield* tell(files, "replaced", { id, name: next.name, type: next.type });
});

export const replace = Effect.fn("files.replace")(function* ({ id, by, alt }: Input<"replace">) {
  const { sql } = yield* Database;
  const now = yield* findRow(id);
  // Sent again after a lost answer. A colleague can have changed the description since.
  if (now.object === by) {
    if (Equal.equals(saidIn(now.alt), saidIn(alt))) return;
    return yield* staffRefusal("condition", forStaff.said("media.saysOther"));
  }
  const [upload] = yield* readStored(sql`SELECT id, ${sql.literal(columns)} FROM files
    WHERE id = ${by} AND NOT in_library AND ${isUnused(sql)}`);
  if (!upload || (yield* (yield* Files).hiddenFromStaff([by])).has(by))
    return yield* staffRefusal("not_found", forStaff.said("media.noUpload"));
  const { id: _, ...next } = upload;
  yield* exchange(id, { ...next, alt }, sql`DELETE FROM files WHERE id = ${by}`);
});

export const bringBack = Effect.fn("files.bringBack")(function* ({
  id,
  former,
}: Input<"bring_back">) {
  const { sql } = yield* Database;
  const { object } = yield* findRow(id);
  if (object === former) return;
  const found = (yield* findFormer(id)).find(({ object }) => object === former);
  if (!found) return yield* staffRefusal("not_found", forStaff.said("media.noFormer"));
  const { replaced_at: _, ...next } = found;
  yield* exchange(id, next, sql`DELETE FROM files_former WHERE object = ${former}`);
});

export const remove = Effect.fn("files.delete")(function* ({ ids, sight }: Input<"delete">) {
  const { sql } = yield* Database;
  const seen = seenBy(sight);
  const [hidden] = yield* readAny(
    sql.unsafe(
      `SELECT f.id FROM files f WHERE f.id IN (SELECT value FROM json_each(?)) AND NOT ${seen.text}
        LIMIT 1`,
      [JSON.stringify(ids), ...seen.values],
    ),
  );
  if (hidden) return yield* staffRefusal("not_found", forStaff.said("media.gone"));
  const [needed] = yield* readAny(sql`SELECT file_id AS id FROM files_used
    WHERE ${isOneOf(sql, "file_id", ids)} AND NOT is_weak LIMIT 1`);
  if (needed) return yield* staffRefusal("in_use", forStaff.said("media.used"));
  yield* sql`DELETE FROM files_used WHERE ${isOneOf(sql, "file_id", ids)}`;
  yield* Effect.all(
    forgetFiles(
      sql,
      sql`${isOneOf(sql, "id", ids)} AND in_library`,
      (yield* Clock.currentTimeMillis) + keepObjects,
    ),
  );
  yield* yield* (yield* Jobs).save(cleanUpJob, {}, { key: "soon" });
});
