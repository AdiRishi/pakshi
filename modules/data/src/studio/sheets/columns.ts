import { labelOf, type FieldDefinition, type Fields } from "@repo/definition";
import { wireMoney } from "@repo/definition/wire";
import {
  amountsOf,
  asText,
  filesIn,
  keyOf,
  storedOr,
  withoutMoney,
  type Stored,
} from "@repo/fields";
import { Files } from "@repo/files";
import { Call, seesAmounts } from "@repo/module/runtime";
import type { Cell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { Collections } from "../../schema/collections.ts";
import { namedBy } from "../../titles/references.ts";
import { titlesAndNames } from "../../titles/title.ts";

type Words = Parameters<typeof asText>[2];

/** One column of a file, with what it says about each row. */
export interface SheetColumn {
  readonly heading: string;
  readonly cell: (stored: Stored) => Cell;
}

/** What to write for the entries and files that these values name. */
export const wordsIn = Effect.fnUntraced(function* (fields: Fields, all: readonly Stored[]) {
  const { timeZone, languages } = (yield* Call).release.definition;
  const references = all.flatMap((stored) => namedBy(fields, stored));
  const titles = yield* titlesAndNames(yield* Collections.forStaff, references, languages[0]);
  const fileIds = all.flatMap((stored) => filesIn(fields, stored, true).map(({ id }) => id));
  const files = yield* (yield* Files).describe([...new Set(fileIds)], { private: true });
  const referencesById = new Map(
    titles.map(({ collection, id, title }) => [`${collection}/${id}`, title]),
  );
  const names = new Map([
    ...titles.map(({ id, title }) => [id, title] as const),
    ...[...files].map(([id, { name }]) => [id, name] as const),
  ]);
  return {
    timeZone,
    nameOf: (id, collection) =>
      collection ? referencesById.get(`${collection}/${id}`) : names.get(id),
  } satisfies Words;
});

/** Without the amounts, also those inside a list, for whoever may not see them. */
export const columnsOf = (
  fields: Fields,
  words: Words,
): Effect.Effect<readonly SheetColumn[], never, Call> =>
  Effect.map(Call, (call) =>
    Object.entries(seesAmounts(call) ? fields : withoutMoney(fields)).flatMap(([name, field]) =>
      columnFor(name, field, words),
    ),
  );

/** A private link opens somebody's record, so it isn't in a file that people send around. */
function columnFor(name: string, field: FieldDefinition, words: Words): readonly SheetColumn[] {
  if (field.kind === "privateLink" || field.kind === "blocks") return [];
  const heading = labelOf(name, field);
  const valueIn = (stored: Stored) => stored[keyOf(name, field)] ?? storedOr(name, field, stored);
  const ifNumber = (write: (value: number) => Cell) => (stored: Stored) =>
    valueIn(stored) === null ? "" : write(Number(valueIn(stored)));
  if (field.kind === "number") return [{ heading, cell: ifNumber((value) => value) }];
  if (field.kind === "price")
    return field.currencies.map((currency) => ({
      heading: `${heading} (${currency})`,
      cell: (stored) =>
        amountsOf(field, valueIn(stored)).find(({ $money }) => $money[1] === currency) ?? "",
    }));
  if (field.kind === "money") {
    const { currency } = field;
    return [
      {
        heading: `${heading} (${currency})`,
        cell: ifNumber((minor) => wireMoney(minor, currency)),
      },
    ];
  }
  return [{ heading, cell: (stored) => asText(field, valueIn(stored), words) }];
}

/** Such as "Bookings 2027-02-14.csv", with the day on the site's clock. */
export const sheetName = Effect.fnUntraced(function* (label: string) {
  const { timeZone } = (yield* Call).release.definition;
  const today = DateTime.makeZonedUnsafe(yield* Clock.currentTimeMillis, { timeZone });
  return `${label} ${DateTime.formatIsoDate(today)}.csv`;
});
