import type { FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { boundFilter, readTests } from "@repo/fields";
import {
  Call,
  checkLimit,
  checkRows,
  type Chosen,
  type Order,
  readPage,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { type ListAsked, standings } from "../contract/staff.ts";
import { takenByHand, ways } from "../rules/by-hand.ts";
import { periods } from "../rules/periods.ts";
import { standing } from "./lines.ts";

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

interface Table {
  readonly name: "payments" | "payments_subscriptions";
  /** The column of the amount. */
  readonly amount: string;
  /** What the latest are first by, as SQL. */
  readonly latest: string;
  readonly filters: Readonly<Record<string, Filterable>>;
}

export const paymentsTable: Table = {
  name: "payments",
  amount: "amount",
  latest: "coalesce(paid_at, created_at)",
  filters: {
    at: { field: { kind: "datetime" }, value: "coalesce(paid_at, created_at)" },
    standing: {
      field: { kind: "select", options: standings },
      value: standing,
    },
    way: {
      field: { kind: "select", options: ["online", ...ways] },
      value: `(SELECT iif(a.provider = '${takenByHand}', a.account, 'online')
        FROM payments_attempts a WHERE a.id = payments.paid_by)`,
    },
  },
};
export const membershipsTable: Table = {
  name: "payments_subscriptions",
  amount: "price",
  latest: "created_at",
  filters: {
    every: { field: { kind: "select", options: periods }, value: "coalesce(span, every)" },
    paidUntil: { field: { kind: "datetime" }, value: "paid_until" },
  },
};

type Asked = Pick<ListAsked, "where" | "orderBy">;

/** Everything that a list finds. `wanted` is what the page says itself, and what somebody typed. */
export const chooseIn = Effect.fnUntraced(function* (
  { name, amount, latest, filters: own }: Table,
  wanted: Statement<object>,
  { where = {}, orderBy = [] }: Asked,
) {
  const { payments } = (yield* Call).release.definition;
  const currencies = Object.keys(payments?.currencies ?? {});
  const filters = new Map([...Object.entries(own), ...amounts(currencies, amount)]);
  const filtered = {
    name,
    names: [...filters.keys()],
    fieldOf: (one: string) => filters.get(one)?.field,
  };
  const tests = yield* Effect.fromResult(readTests(filtered, where));
  const filter = boundFilter(tests, (one) => filters.get(one)?.value ?? "NULL");
  const [text, values] = wanted.compile();
  const [[by, direction] = ["at", "desc"] as const] = orderBy;
  // Those of one amount stay in the order of their time.
  const inTime = by === "at" ? direction : "desc";
  const order: readonly Order[] = [
    ...(by === "amount" ? [{ value: amount, is: "number", direction } as const] : []),
    { value: latest, is: "number", direction: inTime },
    { value: "id", is: "text", direction: inTime },
  ];
  return {
    from: name,
    where: { text: `(${text}) AND ${filter.text}`, values: [...values, ...filter.values] },
    order,
    id: "id",
    addedAt: "created_at",
    names: [],
  } satisfies Chosen;
});

const checkIds = checkRows(Schema.Struct({ id: Schema.String }));

/** One page of it, as the IDs. `asks` is the question, so that a cursor can't go on with another. */
export const pageOfIds = Effect.fnUntraced(function* (
  chosen: Chosen,
  asks: readonly Json[],
  { limit, cursor, total }: Pick<ListAsked, "limit" | "cursor" | "total">,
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
