import { visible } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { conditionOf } from "./sql.ts";

/**
 * Which rows wait for staff, as the site says in `waiting`. Undefined where nothing ever waits. An
 * index has the same text, so SQLite finds it.
 */
export function waitingIn(collection: Collection, alias: string) {
  const { waiting } = collection.definition;
  return waiting && `${conditionOf(collection, waiting, alias)} AND ${visible(collection, alias)}`;
}
