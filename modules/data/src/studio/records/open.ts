import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { SavedRow } from "../../reading/rows.ts";
import { identifier } from "../../schema/text.ts";
import type { RecordName } from "../../writing/looking.ts";
import { findForRecords } from "../find.ts";
import { recordColumns, showRecords } from "./show.ts";

export const openRecord = Effect.fn("records.open")(function* ({
  collection: name,
  id,
}: RecordName) {
  const { sql } = yield* Database;
  const collection = yield* findForRecords(name);
  const rows = yield* sql.unsafe<SavedRow>(
    `SELECT ${yield* recordColumns(collection, true)} FROM ${identifier(collection.table)} e
      WHERE e.id = ? AND e.held_until IS NULL`,
    [id],
  );
  const { records, titles } = yield* showRecords(collection, rows, true);
  const [record] = records;
  if (!record)
    return yield* staffRefusal(
      "not_found",
      { en: "This isn't there any more.", fr: "Ce n'est plus là." },
      { collection: name },
    );
  return { record, titles };
});

/** The answer to a call that has just changed it. */
export const recordAfter = (name: RecordName) =>
  Effect.map(openRecord(name), ({ record }) => record);
