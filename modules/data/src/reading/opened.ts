import { access } from "@repo/access/contract";
import { CurrentAccount } from "@repo/accounts";
import { textOf } from "@repo/fields";
import { ask } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { isContent, type Collection } from "../schema/layout.ts";
import type { SavedRow } from "./rows.ts";
import { asksForThemselves } from "./scope.ts";

const everything = () => true;
const nothing = () => false;

/**
 * Which of these somebody may open, and so gets the private fields of. A visitor opens their own
 * records, and the content that they have access to. The business opens everything.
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
    : rows.filter((row) => row.account_id === accountId).map(({ id }) => textOf(id));
  const open = new Set(ids);
  return (id: string) => open.has(id);
});
