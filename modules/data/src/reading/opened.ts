import { access } from "@repo/access/contract";
import { CurrentAccount } from "@repo/accounts";
import { permissionOn } from "@repo/definition";
import { textOf } from "@repo/fields";
import type { Owner } from "@repo/files/contract";
import { ask, Call, Database, mayDo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { people } from "../titles/references.ts";
import { findTargets } from "./missing.ts";
import { type SavedRow, storedIn, visible } from "./rows.ts";
import { asksForThemselves, isStaffWork, readersOf } from "./scope.ts";

const everything = () => true;
const nothing = () => false;

/** Whether a record is theirs, or names them in one of `readers`. */
function readsIt(collection: Collection, row: SavedRow, accountId: string) {
  const { definition, fields } = collection;
  const stored = storedIn(collection, row);
  const named = (definition.readers ?? []).flatMap((name) => fields.get(name)?.key ?? []);
  return row.account_id === accountId || named.some((key) => stored[key] === accountId);
}

/**
 * Which of these somebody may open, and so gets the private fields of. A visitor opens the records that
 * they may read, but not by a link alone, and the content that they have access to. The business opens
 * everything. `hasLink` says whether they also get the private link: it is the key of the owner, and
 * goes on working when a reader isn't one any more.
 */
const whatOpens = Effect.fnUntraced(function* (collection: Collection, rows: readonly SavedRow[]) {
  if (!(yield* asksForThemselves)) return { opens: everything, hasLink: everything };
  return yield* visitorRights(collection, rows);
});

export const visitorRights = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
) {
  const accountId = yield* (yield* CurrentAccount).id;
  if (accountId === null) return { opens: nothing, hasLink: nothing };
  const { name, definition } = collection;
  const ids = isContent(definition)
    ? yield* ask(access, "opened", {
        accountId,
        collection: name,
        ids: [...new Set(rows.map(({ id }) => textOf(id)))],
      })
    : rows.filter((row) => readsIt(collection, row, accountId)).map(({ id }) => textOf(id));
  const open = new Set(ids);
  const own = new Set(rows.flatMap((row) => (row.account_id === accountId ? textOf(row.id) : [])));
  const hasLink = (id: string) => !collection.latest && own.has(id);
  return { opens: (id: string) => open.has(id), hasLink };
});

/** What `present` needs to know of whoever reads these rows. */
export const rightsTo = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
  { withPrivate }: { readonly withPrivate: boolean },
) {
  const isForThemselves = yield* asksForThemselves;
  // Without its private fields, content has no private file either.
  if (!withPrivate && (!isForThemselves || isContent(collection.definition))) return {};
  const rights = yield* whatOpens(collection, rows);
  return { ...(withPrivate && rights), ...(isForThemselves && { byRight: rights.opens }) };
});

/** Whether somebody who is signed in may read one of these, which have a file. */
const visitorOpens = Effect.fnUntraced(function* (owners: readonly Owner[]) {
  const accountId = yield* (yield* CurrentAccount).id;
  if (accountId === null) return false;
  const { sql } = yield* Database;
  const collections = yield* Collections.all;
  for (const [name, some] of Map.groupBy(owners, (owner) => owner.collection)) {
    const collection = collections.get(name);
    if (!collection) continue;
    if (isContent(collection.definition)) {
      // A draft can have another film than the one that visitors see.
      const ids = some.flatMap(({ id }) => (id.endsWith("/online") ? [id.slice(0, -7)] : []));
      if ((yield* ask(access, "opened", { accountId, collection: name, ids })).length) return true;
      continue;
    }
    const people = readersOf(collection, "e");
    if (!people.length) continue;
    const ids = JSON.stringify(some.map(({ id }) => id.split("/")[0]));
    const [found] = yield* sql.unsafe<object>(
      `SELECT 1 FROM ${identifier(collection.table)} e WHERE e.id IN (SELECT value FROM json_each(?))
        AND ${visible(collection, "e")} AND (${people.map((one) => `${one} = ?`).join(" OR ")}) LIMIT 1`,
      [ids, ...people.map(() => accountId)],
    );
    if (found) return true;
  }
  return false;
});

export const opensFile = Effect.fnUntraced(function* ({
  owners,
}: {
  readonly owners: readonly Owner[];
}) {
  const call = yield* Call;
  if (!isStaffWork(call)) {
    const open: string[] = [];
    for (const [file, uses] of Map.groupBy(owners, (one) => one.file))
      if (yield* visitorOpens(uses)) open.push(file);
    return open;
  }

  const collections = yield* Collections.forStaff;
  const staff = call.staff ?? call.initiator ?? null;
  const open = new Set<string>();
  const records = owners.flatMap(({ collection: to, id: part, file }) => {
    if (to === people) {
      if (mayDo(staff, "people.read")) open.add(file);
      return [];
    }
    const collection = collections.get(to);
    if (!collection) return [];
    if (!collection.staffScope && !mayDo(staff, permissionOn(to, "read"))) return [];
    const [id = "", key] = part.split("/");
    if (
      collection.staffScope &&
      ![...collection.fields.values()].some((field) => field.key === key)
    )
      return [];
    return [{ to, id, file }];
  });
  const status = yield* findTargets(records, call);
  for (const record of records) if (status(record) === "readable") open.add(record.file);
  return [...open];
});
