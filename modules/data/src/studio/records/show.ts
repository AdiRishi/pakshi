import { Accounts } from "@repo/accounts";
import { decode, filesIn, findFiles } from "@repo/fields";
import { Call, mayDo, rightsBehind } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { recordActions, fittingIn } from "../../actions/actions.ts";
import { waitingIn } from "../../conditions/waiting.ts";
import type { SavedRecord } from "../../contract/staff/records.ts";
import { visibleLinks } from "../../reading/references.ts";
import { columnsOf, moderationOf, storedIn, type SavedRow } from "../../reading/rows.ts";
import { Collections } from "../../schema/collections.ts";
import { fieldsOf, type ShownCollection } from "../../schema/layout.ts";
import { namedBy } from "../../titles/references.ts";
import { readersClock, titleColumn, titleReader, titlesAndNames } from "../../titles/title.ts";

/** What `showRecords` needs of a row `e`. */
export const recordColumns = Effect.fnUntraced(function* (
  collection: ShownCollection,
  whole: boolean,
) {
  const collections = yield* Collections.forStaff;
  // Whether a button fits is the site's own filter, which may look at what staff don't see.
  const asWritten = (yield* Collections.all).get(collection.name) ?? collection;
  const { release, staff } = yield* Call;
  const { handlers, languages } = release.definition;
  const column = yield* titleColumn(collections, collection, "e", languages[0]);
  const actions = recordActions(asWritten, handlers, staff);
  return {
    text: `${columnsOf(collection, "e", whole)}, e.deleted_at,
    ${column.text} AS title,
    CASE WHEN e.deleted_at IS NULL THEN ${actions.text} END AS fitting,
    ${waitingIn(asWritten, "e") ?? "0"} AS is_waiting`,
    values: [...column.values, ...actions.values],
  };
});

const timeOf = (value: string | number | null | undefined) =>
  value == null ? null : Number(value);

/** Turns rows into what staff see, with every private value. */
export const showRecords = Effect.fnUntraced(function* (
  collection: ShownCollection,
  rows: readonly SavedRow[],
  whole: boolean,
) {
  const { languages } = (yield* Call).release.definition;
  const collections = yield* Collections.forStaff;
  const readTitle = titleReader(collections, collection, yield* readersClock);
  const fields = fieldsOf(collection.definition);
  const all = rows.map((row) => ({ row, stored: storedIn(collection, row) }));
  const fileOf = yield* findFiles(all.flatMap(({ stored }) => filesIn(fields, stored, true)));
  const owners = [...new Set(rows.flatMap(({ account_id: id }) => (id == null ? [] : String(id))))];
  const accounts = yield* (yield* Accounts).describe(owners);
  const seesPeople = mayDo(yield* rightsBehind, "people.read");

  const references = all.flatMap(({ stored }) => namedBy(fields, stored));
  const titles = yield* titlesAndNames(collections, references, languages[0]);
  const canReference = visibleLinks(collections, titles);
  const records = all.map(({ row, stored }): typeof SavedRecord.Type => {
    const account = row.account_id == null ? null : String(row.account_id);
    const known = account === null ? undefined : accounts.get(account);
    return {
      id: String(row.id),
      version: String(row.version),
      title: readTitle(row.title),
      values: decode(fields, stored, { withPrivate: true, whole, fileOf, canReference }, true),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      account:
        account === null
          ? null
          : {
              id: account,
              name: known?.name ?? null,
              email: (seesPeople && known?.email) || null,
              phone: (seesPeople && known?.phone) || null,
            },
      paymentId: row.payment_id == null ? null : String(row.payment_id),
      deletedAt: timeOf(row.deleted_at),
      isWaiting: Boolean(row.is_waiting),
      actions: fittingIn(row.fitting),
      moderation: collection.approved ? moderationOf(row) : null,
    };
  });
  return { records, titles };
});
