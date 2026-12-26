import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { RecordName } from "../../contract/records.ts";
import { readSaved } from "../../reading/rows.ts";
import { identifier } from "../../schema/text.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { findForRecords } from "../find.ts";
import { recordColumns, showRecords } from "./show.ts";

export const openRecord = Effect.fn("records.open")(function* ({
  collection: name,
  id,
}: RecordName) {
  const { sql } = yield* Database;
  const { seen: collection } = yield* findForRecords(name);
  const rows = yield* readSaved(
    sql.unsafe(
      `SELECT ${yield* recordColumns(collection, true)} FROM ${identifier(collection.table)} e
      WHERE e.id = ? AND e.held_until IS NULL`,
      [id],
    ),
  );
  const { records, titles } = yield* showRecords(collection, rows, true);
  const [record] = records;
  if (!record) return yield* staffRefusal("not_found", forStaff.said("gone"), { collection: name });
  return { record, titles };
});

/** The answer to a call that has just changed it. */
export const recordAfter = (name: RecordName) =>
  Effect.map(openRecord(name), ({ record }) => record);
