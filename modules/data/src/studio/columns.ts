import { isForRecordings } from "@repo/definition";
import { holdsMoney } from "@repo/fields";

import { comparable } from "../conditions/tests.ts";
import { fitsInList } from "../publishing/summary.ts";
import type { ShownCollections } from "../schema/collections.ts";
import { isContent, type Collection, type ShownCollection } from "../schema/layout.ts";
import { titleOf } from "../titles/title.ts";

const most = 6;

/** What a list shows: the title, then what staff can play, and then what else fits into a cell. */
export function columnsFor(collections: ShownCollections, collection: ShownCollection) {
  const title = titleOf(collections, collection)?.own.name;
  const others = [...collection.fields.values()]
    .filter(({ name, field }) => name !== title && field.kind !== "slug" && fitsInList(field))
    .toSorted(
      (one, other) => Number(isForRecordings(other.field)) - Number(isForRecordings(one.field)),
    )
    .map(({ name }) => name);
  return [...(title === undefined ? [] : [title]), ...others].slice(0, most);
}

/** What a list can be filtered and sorted by. */
export const filtersFor = (collection: Collection, seesMoney: boolean) => [
  ...[...collection.fields.values()]
    .filter(({ name, field }) => comparable(collection, name) && (seesMoney || !holdsMoney(field)))
    .map(({ name }) => name),
  ...(isContent(collection.definition) ? ["updatedAt", "publishedAt"] : ["createdAt", "updatedAt"]),
];
