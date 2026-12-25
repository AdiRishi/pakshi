import { Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { offeredBy } from "../catalogue/product.ts";
import { freeStock } from "../catalogue/stock.ts";
import { allot } from "../rules/allot.ts";
import { problemOf } from "../rules/codes.ts";
import { priceOfThings } from "../rules/totals.ts";
import { shopOfSite } from "../site.ts";
import { findCode } from "./code.ts";

export const OptionsText = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const readOptions = Schema.decodeSync(OptionsText);
export const writeOptions = Schema.encodeSync(OptionsText);

interface LineRow {
  readonly id: string;
  readonly product: string;
  readonly variant: string;
  readonly note: string;
  readonly quantity: number;
  readonly title: string;
  readonly options: string;
  readonly price: number;
}

/** A cart with the prices and the stock of this moment. */
export const readCart = Effect.fnUntraced(function* (owner: string, language: string) {
  const { sql, batch } = yield* Database;
  const { currency } = yield* shopOfSite;
  const [carts, rows] = yield* batch([
    sql<{ code: string | null; order_id: string | null }>`SELECT code, order_id FROM shop_carts
      WHERE owner = ${owner}`,
    sql<LineRow>`SELECT * FROM shop_cart_lines WHERE owner = ${owner} ORDER BY added_at, id`,
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
  const { code = null, order_id: order = null } = carts[0] ?? {};
  const offered = yield* offeredBy(
    rows.map(({ product }) => product),
    language,
  );
  const free = yield* freeStock(
    rows.map(({ variant }) => variant),
    order,
  );
  const given = allot(rows, (variant) => (offered.has(variant) ? free(variant) : 0));
  const lines = rows.map((row, index) => {
    const now = offered.get(row.variant) ?? null;
    return {
      id: row.id,
      variant: row.variant,
      quantity: row.quantity,
      note: row.note,
      /** What it costed when the buyer chose it. */
      seenPrice: row.price,
      /** `null` for something that isn't sold any more. The title is then the last one. */
      offered: now,
      title: now?.title ?? row.title,
      options: now?.options ?? readOptions(row.options),
      /** How many of these the buyer can have. */
      given: given[index] ?? 0,
    };
  });
  return { order, code, currency, lines };
});
export type CartNow = Effect.Success<ReturnType<typeof readCart>>;
export type CartLine = CartNow["lines"][number];

/** What can be bought of a cart now: as many of each thing as there are. */
export const buyable = ({ lines }: Pick<CartNow, "lines">) =>
  lines.flatMap(({ offered, given, note }) =>
    offered && given > 0 ? [{ ...offered, quantity: given, note }] : [],
  );

/** The code of a cart, with what is wrong with it for things of this price. */
export const codeOf = Effect.fnUntraced(function* (
  { code: name, currency, order }: Pick<CartNow, "code" | "currency" | "order">,
  things: Parameters<typeof priceOfThings>[0],
) {
  if (name === null) return { name, takes: null, problem: null };
  const code = yield* findCode(name, currency, order);
  const problem = problemOf(code, priceOfThings(things), yield* Clock.currentTimeMillis);
  return { name, takes: problem ? null : (code?.takes ?? null), problem };
});
