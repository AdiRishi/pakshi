import { comparable } from "../conditions/tests.ts";
import { fitsInList, isForRecordings } from "../publishing/summary.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { titleField } from "../titles/title.ts";

const most = 6;

/** What a list shows: the title, then what staff can play, and then what else fits into a cell. */
export function columnsFor(collection: Collection) {
  const title = titleField(collection)?.name;
  const others = [...collection.fields.values()]
    .filter(({ name, field }) => name !== title && field.kind !== "slug" && fitsInList(field))
    .toSorted(
      (one, other) => Number(isForRecordings(other.field)) - Number(isForRecordings(one.field)),
    )
    .map(({ name }) => name);
  return [...(title === undefined ? [] : [title]), ...others].slice(0, most);
}

/** What a list can be filtered and sorted by. */
export const filtersFor = (collection: Collection) => [
  ...[...collection.fields.keys()].filter((name) => comparable(collection, name)),
  ...(isContent(collection.definition) ? ["updatedAt", "publishedAt"] : ["createdAt", "updatedAt"]),
];
