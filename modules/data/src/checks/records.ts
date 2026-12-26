import type { Json } from "@repo/definition/wire";
import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Row } from "../contract/index.ts";
import { present } from "../reading/present.ts";
import { columnsOf, parseMore, readSaved, type SavedRow } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import type { Change, NewRecord } from "../writing/changes.ts";
import { divide } from "../writing/saving.ts";
import { targeted } from "../writing/steps.ts";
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

interface Saving {
  readonly collection: Collection;
  readonly change: Change;
  /** The values as they were sent. */
  readonly written: Json;
}

const readBefore = Effect.fnUntraced(function* ({ collection, change }: Saving) {
  if (change.change !== "update") return undefined;
  const { sql } = yield* Database;
  const { text, values } = targeted(change.target);
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
        WHERE ${text}`,
      values,
    ),
  );
  return row;
});

/** The row as it would be after a change, or nothing if there is no such record. */
function rowAfter({ collection, change }: Saving, before: SavedRow | undefined, now: number) {
  if (change.change === "create") return rowOf(collection, change.record, now);
  if (change.change !== "update" || !before) return undefined;
  const { columns, more } = divide(collection.fields.values(), change.edit.values);
  return {
    ...before,
    ...Object.fromEntries(columns),
    version: change.edit.version,
    updated_at: now,
    more: JSON.stringify({ ...parseMore(before.more ?? "{}"), ...parseMore(more ?? "{}") }),
  } satisfies SavedRow;
}

/** What the site refuses of these records and answers, before any of them is saved. */
export const findRefusedRecords = Effect.fnUntraced(function* (
  collection: Collection,
  saving: readonly Saving[],
  language: string,
) {
  if (!(yield* hasCheck(collection.name))) return [];
  const now = yield* Clock.currentTimeMillis;
  const found: { before: SavedRow | undefined; after: SavedRow; written: Json }[] = [];
  for (const one of saving) {
    const before = yield* readBefore(one);
    const after = rowAfter(one, before, now);
    if (after) found.push({ before, after, written: one.written });
  }
  const shown = { withPrivate: true, whole: true };
  const entries = yield* present(
    collection,
    found.map(({ after }) => after),
    shown,
  );
  const rows = found.flatMap(({ before }) => (before ? [before] : []));
  const were = yield* present(collection, rows, shown);
  const shownBefore = new Map<SavedRow, Row>(
    rows.flatMap((row, at) => (were[at] ? [[row, were[at]] as const] : [])),
  );
  return yield* askSite(
    collection,
    found.map(({ before, after, written }, at) => ({
      id: String(after.id),
      language,
      entry: entries[at] ?? {},
      before: (before && shownBefore.get(before)) ?? null,
      written,
    })),
  );
});

/** Refuses all of these changes if the site doesn't want one of them. */
export const checkRecords = Effect.fnUntraced(function* (
  saving: readonly Saving[],
  language: string,
) {
  for (const [collection, own] of Map.groupBy(saving, (one) => one.collection)) {
    const refused = yield* findRefusedRecords(collection, own, language);
    const [first] = refused;
    if (first) return yield* yield* refusalOf(collection, [first]);
  }
});
