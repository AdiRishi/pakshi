import { access } from "@repo/access/contract";
import { CurrentAccount } from "@repo/accounts";
import { textOf } from "@repo/fields";
import { ask } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { isContent, type Collection } from "../schema/layout.ts";
import { type SavedRow, storedIn } from "./rows.ts";
import { asksForThemselves } from "./scope.ts";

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
export const whatOpens = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
) {
  if (!(yield* asksForThemselves)) return { opens: everything, hasLink: everything };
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
  return { opens: (id: string) => open.has(id), hasLink: (id: string) => own.has(id) };
});
