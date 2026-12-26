import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { present } from "../reading/present.ts";
import { columnsOf, parseMore, readSaved, type SavedRow } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import type { Change, NewRecord } from "../writing/changes.ts";
import { divide } from "../writing/saving.ts";
import { deleted, targeted } from "../writing/steps.ts";
import { askSite, hasCheck, refusalOf } from "./ask-site.ts";

/** A new record as the table would have it. */
export function rowOf({ fields }: Collection, record: NewRecord, now: number): SavedRow {
  const { columns, more } = divide(fields.values(), record.values);
  return {
    ...Object.fromEntries(columns),
    id: record.id,
    version: record.version,
    created_at: now,
    updated_at: now,
    account_id: record.accountId,
    more: more ?? "{}",
  };
}

/** The row as it is and as it would be. Nothing if the change makes and changes no record. */
const rowsFor = Effect.fnUntraced(function* (collection: Collection, change: Change, now: number) {
  if (change.change === "create")
    return { before: undefined, after: rowOf(collection, change.record, now) };
  if (change.change !== "update" && change.change !== "bringBack") return undefined;
  const isDeleted = change.change === "bringBack";
  const { sql } = yield* Database;
  const { text, values } = (isDeleted ? deleted : targeted)(change.target);
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
        WHERE ${text}`,
      values,
    ),
  );
  if (!row) return undefined;
  // Nobody sees a deleted one, so it is new to them.
  if (change.change === "bringBack") return { before: undefined, after: row };
  const { columns, more } = divide(collection.fields.values(), change.edit.values);
  const after: SavedRow = {
    ...row,
    ...Object.fromEntries(columns),
    version: change.edit.version,
    updated_at: now,
    ...(change.edit.accountId !== undefined && { account_id: change.edit.accountId }),
    more: JSON.stringify({ ...parseMore(row.more ?? "{}"), ...parseMore(more ?? "{}") }),
  };
  return { before: row, after };
});

/** What the site refuses of a record or an answer, before it is saved. */
export const findRefusedRecord = Effect.fnUntraced(function* (
  collection: Collection,
  change: Change,
  language: string,
) {
  if (!(yield* hasCheck(collection.name))) return [];
  const found = yield* rowsFor(collection, change, yield* Clock.currentTimeMillis);
  if (!found) return [];
  const { before, after } = found;
  const [entry = {}, was = null] = yield* present(collection, before ? [after, before] : [after], {
    withPrivate: true,
    whole: true,
  });
  return yield* askSite(collection, [{ language, entry, before: was }]);
});

/** Refuses a change that the site doesn't want. */
export const checkRecord = Effect.fnUntraced(function* (
  collection: Collection,
  change: Change,
  language: string,
) {
  const refused = yield* findRefusedRecord(collection, change, language);
  if (refused.length) return yield* yield* refusalOf(collection, refused);
});
