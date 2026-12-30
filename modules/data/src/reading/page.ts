import type { FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { holdsMany } from "@repo/fields";
import { Call, type HowMuch, type Order, readPage, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { comparable } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { priceOrder, columnTypeOf, isContent, type Collection } from "../schema/layout.ts";
import { firstCurrency } from "./currencies.ts";
import { checkSaved } from "./rows.ts";
import { isStaffWork, sourceFor, type Condition } from "./scope.ts";

type OrderBy = DataInput<"data.list">["orderBy"];

/** Everything that a list finds, before anybody asks for a page of it. */
export interface ListAsked {
  readonly collection: Collection;
  readonly wanted: Condition;
  /** The same with fewer rows to look at, if somebody has looked for them already. */
  readonly narrowed?: Condition;
  readonly orderBy: OrderBy;
  /** What decides the order if nobody chooses one. The newest is first. */
  readonly newest: string;
  /** Whether the reader may see all private fields. A cursor holds the values that a list is sorted by. */
  readonly withPrivate: boolean;
  /** What else makes this list another one than the next, so that a cursor can't change it. */
  readonly list: readonly Json[];
  /** The currencies in which a price sorts, as `currenciesFor` finds them. Without it, the first one of the site. */
  readonly currencies?: readonly string[] | undefined;
}

export interface PageAsked extends ListAsked, HowMuch {
  /** What to select from `e`, as SQL. */
  readonly columns: string | Condition;
}

/**
 * Two entries can share everything that somebody sorts by, so something else decides in the end: for
 * a record its row number, which grows with each one that is saved, and for content the ID.
 */
const orderOf = Effect.fnUntraced(function* (
  collection: Collection,
  orderBy: OrderBy,
  { newest, withPrivate, ...asked }: Pick<ListAsked, "newest" | "withPrivate" | "currencies">,
) {
  const call = yield* Call;
  const chosen = orderBy.length ? orderBy : ([[newest, "desc"]] as const);
  const order: Order[] = [];
  for (const [name, direction] of chosen) {
    const price = collection.fields.get(name);
    if (price?.field.kind === "price") {
      const { currencies } = price.field;
      const best = asked.currencies ?? [yield* firstCurrency];
      const wanted = best.find((one) => currencies.includes(one));
      if (wanted === undefined)
        return yield* new Refusal({
          code: "invalid",
          message: `${collection.name}.${name} has no amounts in ${best.at(-1) || "a currency that the site collects"}, so nothing can be sorted by them.`,
          fix: `Pass currency: ${currencies.map((one) => `"${one}"`).join(" or ")}.`,
          collection: collection.name,
          fields: [name],
        });
      const value = priceOrder(price, wanted, "e", direction);
      order.push({ value, is: "number", direction });
      continue;
    }
    const field = comparable(collection, name);
    if (
      !field ||
      holdsMany(field) ||
      (field.kind === "reference" &&
        isStaffWork(call) &&
        call.release.definition.collections[field.to]?.staffScope)
    )
      return yield* new Refusal({
        code: "invalid",
        message: `${collection.name} can't be sorted by ${name}.`,
        collection: collection.name,
        fields: [name],
      });
    if (!withPrivate && "private" in field && field.private)
      return yield* new Refusal({
        code: "invalid",
        message: `${collection.name}.${name} is private, and the order of a list and its nextCursor would tell what it is.`,
        fix: `If whoever gets this list may know it, read it with site.system.data.${collection.name} and withPrivate: true.`,
        collection: collection.name,
        fields: [name],
      });
    order.push({
      value: valueOf(collection, name, "e"),
      is: isText(field) ? "text" : "number",
      direction,
    });
  }
  const last: Pick<Order, "value" | "is"> = isContent(collection.definition)
    ? { value: "e.id", is: "text" }
    : { value: "e.rowid", is: "number" };
  return [...order, { ...last, direction: order.at(-1)?.direction ?? "desc" }] as const;
});

const isText = (field: FieldDefinition | undefined) =>
  field !== undefined && columnTypeOf(field) === "TEXT";

export const rowsOf = Effect.fnUntraced(function* (asked: ListAsked) {
  const { collection, wanted, narrowed = wanted, orderBy } = asked;
  return {
    from: `${sourceFor(collection, wanted)} e`,
    where: narrowed,
    order: yield* orderOf(collection, orderBy, asked),
  };
});

/** One page of a collection. */
export const readPageOf = Effect.fnUntraced(function* ({
  columns,
  limit,
  cursor,
  skip,
  total,
  onlyCounts,
  isLenient,
  ...asked
}: PageAsked) {
  const { collection, list, wanted, orderBy } = asked;
  const all = yield* rowsOf(asked);
  const page = yield* readPage({
    ...all,
    columns,
    limit,
    cursor,
    skip,
    total,
    onlyCounts,
    isLenient,
    // The condition without its values, because "still to come" is another time on each page. A
    // price sorts by its amount in one currency, and a cursor belongs to that one.
    list: [
      collection.name,
      ...list,
      wanted.text,
      [...orderBy],
      all.order.map(({ value }) => value),
    ],
  });
  return { ...page, rows: yield* checkSaved(page.rows) };
});
