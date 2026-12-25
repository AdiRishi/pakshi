import { visible } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { conditionOf } from "./sql.ts";

/**
 * Which rows wait for staff: what visitors sent and nobody has dealt with, or what the site says in
 * `waiting`. Undefined where nothing ever waits. An index has the same text, so SQLite finds it.
 */
export function waitingIn(collection: Collection, alias: string) {
  const { made, waiting } = collection.definition;
  const wanted =
    made === "form"
      ? `${alias}.handled_at IS NULL`
      : waiting && conditionOf(collection, waiting, alias);
  return wanted && `${wanted} AND ${visible(collection, alias)}`;
}
