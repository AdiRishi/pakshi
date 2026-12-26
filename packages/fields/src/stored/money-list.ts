import type { FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { SortedListing } from "@repo/module/contract";
import {
  Call,
  checkLimit,
  checkRows,
  type Chosen,
  type Order,
  readPage,
  seesAmounts,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { boundFilter, readTests } from "./filters.ts";

/*
 * Lists for staff of what has an amount and a time and is no collection: payments, memberships, orders.
 */

/** Something that staff can narrow a list by, with its value as SQL. */
interface Filterable {
  readonly field: FieldDefinition;
  readonly value: string;
}

/** An amount of one currency says nothing about those of another, so each has a filter of its own. */
const amounts = (currencies: readonly string[], amount: string) =>
  currencies.map((currency): [string, Filterable] => [
    `amount${currency}`,
    { field: { kind: "money", currency }, value: `iif(currency = '${currency}', ${amount}, NULL)` },
  ]);

/** A table with the columns `id` and `currency`. The rest is SQL. */
export interface MoneyTable {
  readonly name: string;
  readonly amount: string;
  /** What the latest are first by. */
  readonly latest: string;
  readonly createdAt: string;
  readonly filters: Readonly<Record<string, Filterable>>;
}

/**
 * Everything that a list finds. `wanted` is what the page says itself, and what somebody typed.
 * `usually` is the order if nobody asks for one: a queue has whoever has waited longest first. `first`
 * is what is true of what stands before all others, as SQL.
 */
export const chooseIn = Effect.fnUntraced(function* (
  { name, amount, latest, createdAt, filters: own }: MoneyTable,
  wanted: Statement<object>,
  { where = {}, orderBy = [] }: Pick<SortedListing, "where" | "orderBy">,
  { usually = "desc", first }: { readonly usually?: "asc" | "desc"; readonly first?: string } = {},
) {
  const call = yield* Call;
  // Whoever may read no amounts can't find them out by a filter or an order either.
  const sees = seesAmounts(call);
  const { payments } = call.release.definition;
  const currencies = sees ? Object.keys(payments?.currencies ?? {}) : [];
  const filters = new Map([...Object.entries(own), ...amounts(currencies, amount)]);
  const filtered = {
    language: call.release.definition.languages[0],
    name,
    names: [...filters.keys()],
    fieldOf: (one: string) => filters.get(one)?.field,
  };
  const tests = yield* Effect.fromResult(readTests(filtered, where));
  const filter = boundFilter(tests, (one) => filters.get(one)?.value ?? "NULL");
  const [text, values] = wanted.compile();
  const [[by, direction] = ["at", usually] as const] = orderBy;
  // Those of one amount stay in the order of their time.
  const inTime = by === "at" ? direction : "desc";
  const order: readonly Order[] = [
    ...(first === undefined ? [] : [{ value: first, is: "number", direction: "desc" } as const]),
    ...(by === "amount" && sees ? [{ value: amount, is: "number", direction } as const] : []),
    { value: latest, is: "number", direction: inTime },
    { value: "id", is: "text", direction: inTime },
  ];
  return {
    from: name,
    where: { text: `(${text}) AND ${filter.text}`, values: [...values, ...filter.values] },
    order,
    id: "id",
    addedAt: createdAt,
    names: [],
  } satisfies Chosen;
});

const checkIds = checkRows(Schema.Struct({ id: Schema.String }));

/** One page of it, as the IDs. `asks` is the question, so that a cursor can't go on with another. */
export const pageOfIds = Effect.fnUntraced(function* (
  chosen: Chosen,
  asks: readonly Json[],
  { limit, cursor, total }: Pick<SortedListing, "limit" | "cursor" | "total">,
) {
  const page = yield* readPage({
    ...chosen,
    columns: "id",
    limit: yield* checkLimit(limit),
    cursor,
    total,
    list: [chosen.from, ...asks],
  });
  return { ...page, ids: (yield* checkIds(page.rows)).map(({ id }) => id) };
});

/** The rows of a page, in its order. */
export const inOrderOf = <Row extends { readonly id: string }>(
  ids: readonly string[],
  rows: readonly Row[],
) => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
};
