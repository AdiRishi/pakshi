import type { Where } from "@repo/definition";
import { holdsMoney } from "@repo/fields";
import { Call, seesAmounts, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { filterOf, valueOf } from "../conditions/sql.ts";
import { readWhere } from "../conditions/tests.ts";
import type { Condition } from "../reading/scope.ts";
import { Collections, type ShownCollections } from "../schema/collections.ts";
import type { Collection, ShownCollection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titleColumn, titleOf } from "../titles/title.ts";

/** SQLite in an object takes 32 arguments for a function, and one is the line between the texts. */
const atOnce = 30;
const mostWords = 8;

/** Every word has to be somewhere in the texts of an entry, or in the name that it has from another. */
export function searchFor(
  collections: ShownCollections,
  collection: ShownCollection,
  language: string,
  search: string | null,
): Condition {
  const words = (search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  const own = [...collection.fields.values()]
    .filter(
      ({ field }) => field.kind === "text" || field.kind === "slug" || field.kind === "select",
    )
    .map(({ name }) => valueOf(collection, name, "e"));
  const texts = titleOf(collections, collection)?.of
    ? [...own, titleColumn(collections, collection, "e", language)]
    : own;
  if (!words.length) return { text: "1", values: [] };
  const parts = Array.from({ length: Math.ceil(texts.length / atOnce) }, (_, index) =>
    texts.slice(index * atOnce, (index + 1) * atOnce),
  );
  if (!parts.length) return { text: "0", values: [] };
  const hasWord = parts
    .map((part) => `instr(lower(concat_ws(char(10), ${part.join(", ")})), lower(?)) > 0`)
    .join(" OR ");
  return {
    text: words.map(() => `(${hasWord})`).join(" AND "),
    values: words.flatMap((word) => parts.map(() => word)),
  };
}

export interface Asked {
  readonly search: string | null;
  readonly where: Where;
  readonly orderBy: readonly (readonly [name: string, direction: "asc" | "desc"])[];
}

/** Whoever may not see amounts could still find one by asking which records cost more than another. */
const checkAmounts = Effect.fnUntraced(function* (
  { definition: { fields } }: Collection,
  { where, orderBy }: Asked,
) {
  if (seesAmounts(yield* Call)) return;
  const names = [...Object.keys(where), ...orderBy.map(([name]) => name)];
  const amount = names.find((name) => {
    const field = fields[name];
    return field !== undefined && holdsMoney(field);
  });
  if (amount !== undefined)
    return yield* staffRefusal("not_allowed", forStaff.said("noAmounts"), { fields: [amount] });
});

/** Joins what a list always leaves out with what somebody looks for. */
export const narrow = Effect.fnUntraced(function* (
  collection: ShownCollection,
  language: string,
  scope: string,
  asked: Asked,
) {
  yield* checkAmounts(collection, asked);
  const { search, where } = asked;
  const found = searchFor(yield* (yield* Collections).forStaff, collection, language, search);
  const tests = yield* Effect.fromResult(readWhere(collection, where));
  const filter = filterOf(collection, tests, "e");
  return {
    text: `(${scope}) AND ${found.text} AND ${filter.text}`,
    values: [...found.values, ...filter.values],
  } satisfies Condition;
});
