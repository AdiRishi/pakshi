import { isEmailDestination, permissionOn } from "@repo/definition";
import type { EmailSource } from "@repo/email";
import { Call, Database, mayWork, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { RecordName } from "../../contract/records.ts";
import { readSaved } from "../../reading/rows.ts";
import { staffSelection } from "../../reading/scope.ts";
import { identifier } from "../../schema/text.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { findForRecords } from "../find.ts";
import { recordColumns, showRecords } from "./show.ts";

export const openRecord = Effect.fn("records.open")(function* (
  { collection: name, id }: RecordName,
  written?: string,
) {
  const { sql } = yield* Database;
  const { seen: collection } = yield* findForRecords(name);
  const afterWrite = collection.staffScope && written !== undefined;
  const access = staffSelection(
    collection,
    { record: "e" },
    (yield* Call).staff,
    afterWrite ? "edit" : "read",
  );
  const same = afterWrite ? " AND e.version = ? AND e.deleted_at IS NULL" : "";
  const read = (table: string) =>
    Effect.flatMap(recordColumns(collection, true), (columns) =>
      readSaved(
        sql.unsafe(
          `SELECT ${columns.text} FROM ${identifier(table)} e WHERE e.id = ? AND e.held_until IS NULL AND ${access.text}${same}`,
          [...columns.values, id, ...access.values, ...(afterWrite ? [written] : [])],
        ),
      ),
    );
  const rows = yield* read(collection.table);
  const { records, titles } = yield* showRecords(collection, rows, true);
  const [record] = records;
  if (!record) return yield* staffRefusal("not_found", forStaff.said("gone"), { collection: name });
  const { approved } = collection;
  if (!approved || !record.moderation?.isOnline || record.moderation.state === "approved")
    return { record, approved: null, titles };
  const before = yield* showRecords(collection, yield* read(approved.table), true);
  return {
    record,
    approved: before.records[0]?.values ?? null,
    titles: [...titles, ...before.titles],
  };
});

/** The answer to a call that has just changed it. */
export const recordAfter = (name: RecordName, written?: string) =>
  Effect.map(openRecord(name, written), ({ record }) => record);

export const canReadEmailSource = Effect.fnUntraced(
  function* (source: EmailSource) {
    const { collection, field } = source;
    const { seen } = yield* findForRecords(collection);
    if (!mayWork((yield* Call).staff, permissionOn(collection, "read"), seen.staffScope?.directory))
      return false;
    if (field !== null) {
      const name =
        field === "accountId"
          ? field
          : [...seen.fields.values()].find(({ key }) => key === field)?.name;
      if (!name || !isEmailDestination(seen.definition, name)) return false;
    }
    const { record } = yield* openRecord(source);
    return record.deletedAt === null;
  },
  Effect.catchTag("Refusal", () => Effect.succeed(false)),
  Effect.orDie,
);
