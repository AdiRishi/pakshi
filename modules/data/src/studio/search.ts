import { foldText, type FieldDefinition, type Where } from "@repo/definition";
import { type Scalar, holdsMoney, isSearchText, searchableIn, partsOfAddress } from "@repo/fields";
import {
  Call,
  Database,
  letOthersIn,
  rowsOf,
  seesAmounts,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { candidates, defaultMatches, valueOf } from "../conditions/sql.ts";
import { filterFor } from "../reading/filter.ts";
import type { ListAsked } from "../reading/page.ts";
import { staffSelection, type Condition } from "../reading/scope.ts";
import { Collections, type ShownCollections } from "../schema/collections.ts";
import type { Collection, ShownCollection } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titleColumn, titleOf } from "../titles/title.ts";
import { askOthers, isOfOthers } from "./of-others.ts";

/** SQLite in an object takes 32 arguments for a function, and one is the line between the texts. */
const atOnce = 30;
const mostWords = 8;

/**
 * Where the texts of a group or an address are in its stored value. A private one is left out,
 * because whoever searches a list doesn't see that it is what was found.
 */
function textsInside(field: FieldDefinition, path = "$"): readonly string[] {
  if (field.kind === "address") return partsOfAddress.map((part) => `${path}[0]."${part}"`);
  return searchableIn(field).flatMap(({ key, field: inside }) => {
    const inner = `${path}[0]."${key}"`;
    return isSearchText(inside) ? [inner] : textsInside(inside, inner);
  });
}

/** Every word has to be somewhere in the texts of an entry, or in the name that it has from another. */
export const searchFor = Effect.fnUntraced(function* (
  collections: ShownCollections,
  collection: ShownCollection,
  language: string,
  search: string | null,
  titleOnly = false,
): Effect.fn.Return<Condition & { readonly scan: boolean }, never, Call> {
  const words = (search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  if (!words.length) return { text: "1", values: [], scan: false };
  const fields = [...collection.fields.values()];
  const own = fields.flatMap(({ name, field }) =>
    isSearchText(field)
      ? [valueOf(collection, name, "e", true)]
      : textsInside(field).map(
          (path) => `${valueOf(collection, name, "e", true)} ->> ${literal(path)}`,
        ),
  );
  const inherited = titleOf(collections, collection)?.of;
  const title =
    inherited || titleOnly
      ? yield* titleColumn(collections, collection, "e", language, true)
      : undefined;
  const texts: Condition[] = titleOnly ? [] : own.map((text) => ({ text, values: [] }));
  if (title) texts.push(title);
  const parts = Array.from({ length: Math.ceil(texts.length / atOnce) }, (_, index) =>
    texts.slice(index * atOnce, (index + 1) * atOnce),
  );
  if (!parts.length) return { text: "0", values: [], scan: false };
  const hasWord = parts
    .map((part) => `instr(concat_ws(char(10), ${part.map((one) => one.text).join(", ")}), ?) > 0`)
    .join(" OR ");
  const values: Scalar[] = [];
  const bind = (value: string) => {
    values.push(value);
    return "?";
  };
  let scan = true;
  const tests = words.map(foldText).map((word) => {
    const outside = title || fields.some(({ field }) => defaultMatches(field, word));
    const narrow = outside ? undefined : candidates(collection, "e", word, bind);
    if (narrow) scan = false;
    for (const part of parts) {
      for (const column of part) values.push(...column.values);
      values.push(word);
    }
    return `(${narrow ?? "1"} AND (${hasWord}))`;
  });
  return { text: tests.join(" AND "), values, scan, byRow: !scan };
});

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
  const found = yield* searchFor(yield* Collections.forStaff, collection, language, search);
  const filters = Object.entries(where);
  const own = Object.fromEntries(filters.filter(([name]) => !isOfOthers(name)));
  const filter = yield* filterFor(collection, own, "e");
  const ofOthers = yield* Effect.forEach(
    filters.filter(([name]) => isOfOthers(name)),
    ([name, wanted]) =>
      Effect.map(askOthers(collection, name, wanted), ({ ids }): Condition => ({
        text: "e.id IN (SELECT value FROM json_each(?))",
        values: [JSON.stringify(ids)],
      })),
  );
  const access = staffSelection(collection, "e", (yield* Call).staff);
  const all = [{ text: scope, values: [] }, access, found, filter, ...ofOthers];
  return {
    scan: found.scan,
    byRow: found.byRow || filter.byRow,
    text: all.map(({ text }) => `(${text})`).join(" AND "),
    values: all.flatMap(({ values }) => values),
  };
});

const rowsAtOnce = 20_000;
/** Beyond this a page is full soon, and the list of rows itself would be the work. */
const mostFound = 20_000;

const readLast = rowsOf(Schema.Struct({ last: Schema.NullOr(Schema.Int) }));
const readRows = rowsOf(Schema.Struct({ row: Schema.Int }));

/**
 * Short words and names from other entries can require a scan. Break it into pieces because
 * nobody else gets an answer while SQLite reads the table. The list still has the whole
 * condition, for what changed in between. It can't be used inside a transaction.
 */
export const inPieces = Effect.fnUntraced(function* <
  Asked extends ListAsked & { wanted: { scan: boolean } },
>(asked: Asked) {
  if (!asked.wanted.scan) return asked;
  const { sql } = yield* Database;
  const { collection, wanted } = asked;
  const row = collection.isDrafts ? "e.row" : "e.rowid";
  const from = `${collection.source} e`;
  const [{ last } = { last: 0 }] = yield* readLast(
    sql.unsafe(`SELECT max(${row}) AS last FROM ${from}`),
  );
  if (last === null || last <= rowsAtOnce) return asked;
  const found: number[] = [];
  for (let start = 0; start < last; start += rowsAtOnce) {
    const some = yield* readRows(
      sql.unsafe(
        `SELECT ${row} AS row FROM ${from}
          WHERE ${row} > ${start} AND ${row} <= ${start + rowsAtOnce} AND (${wanted.text})`,
        wanted.values,
      ),
    );
    for (const one of some) found.push(one.row);
    if (found.length > mostFound) return asked;
    yield* letOthersIn;
  }
  const narrowed: Condition = {
    text: `${row} IN (SELECT value FROM json_each(?)) AND (${wanted.text})`,
    values: [JSON.stringify(found), ...wanted.values],
  };
  return { ...asked, narrowed };
});
