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
 * Which of these somebody may open, and so gets the private fields of. A visitor opens the
 * records that they may read, but not by a link alone, and the content that they have access to. The business opens everything.
 */
export const whatOpens = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
) {
  if (!(yield* asksForThemselves)) return everything;
  const accountId = yield* (yield* CurrentAccount).id;
  if (accountId === null) return nothing;
  const { name, definition } = collection;
  const ids = isContent(definition)
    ? yield* ask(access, "opened", {
        accountId,
        collection: name,
        ids: [...new Set(rows.map(({ id }) => textOf(id)))],
      })
    : rows.filter((row) => readsIt(collection, row, accountId)).map(({ id }) => textOf(id));
  const open = new Set(ids);
  return (id: string) => open.has(id);
});
