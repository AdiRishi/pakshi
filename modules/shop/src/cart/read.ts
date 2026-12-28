import { checkRows, Database, hash, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { OptionsText } from "../catalogue/options.ts";
import { offeredBy } from "../catalogue/product.ts";
import { marketOfCart } from "../prices/markets.ts";
import { buyerGroups } from "../prices/now.ts";
import { problemOf } from "../rules/codes.ts";
import { priceOfThings, totalsOf } from "../rules/totals.ts";
import { allot } from "../stock/allot.ts";
import { findCodes } from "./code.ts";

const checkCarts = checkRows(
  Schema.Struct({ code: Schema.NullOr(Schema.String), order_id: Schema.NullOr(Schema.String) }),
);
const checkLines = checkRows(
  Schema.Struct({
    id: Schema.String,
    product: Schema.String,
    variant: Schema.String,
    note: Schema.String,
    quantity: Schema.Int.check(Schema.isGreaterThan(0)),
    title: Schema.String,
    options: OptionsText,
    price: Schema.Int,
    currency: Schema.String,
  }),
);

export const selectionOf = Effect.fnUntraced(function* (owner: string) {
  const { sql, batch } = yield* Database;
  const market = yield* marketOfCart(owner);
  const [carts, items] = yield* batch([
    sql`SELECT code, order_id FROM shop_carts WHERE owner = ${owner}`,
    sql`SELECT * FROM shop_cart_lines WHERE owner = ${owner} ORDER BY added_at, id`,
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
  const [cart] = yield* checkCarts(carts);
  const code = cart?.code ?? null;
  const order = cart?.order_id ?? null;
  return { order, code, market, lines: yield* checkLines(items) };
});

type Selection = Pick<CartNow, "market" | "code"> & {
  readonly lines: readonly Pick<CartLine, "id" | "quantity">[];
};

// Item identities and quantities also change on sign-in and when a payment clears the cart.
export const cartRevision = ({ market, code, lines }: Selection) =>
  hash(market.id, JSON.stringify([code, lines.map(({ id, quantity }) => [id, quantity])]));

export const checkRevision = Effect.fnUntraced(function* (selection: Selection, expected: string) {
  if ((yield* cartRevision(selection)) !== expected)
    return yield* new Refusal({
      code: "condition",
      message: "Your cart changed. Review it before continuing.",
    });
});

/** A cart with the prices and the stock of this moment. */
export const readCart = Effect.fnUntraced(function* (owner: string, language: string) {
  const { order, code, market, lines: rows } = yield* selectionOf(owner);
  const offered = yield* offeredBy(
    rows.map(({ product }) => product),
    language,
    market,
  );
  const quantities = yield* allot(rows, order);
  const lines = rows.map((row, index) => {
    const now = offered.get(row.variant) ?? null;
    const stock = now && quantities[index];
    return {
      id: row.id,
      variant: row.variant,
      quantity: row.quantity,
      note: row.note,
      /** What it costed when the buyer chose it. */
      seenPrice: row.price,
      seenCurrency: row.currency,
      /** `null` for something that isn't sold any more. The title is then the last one. */
      offered: now,
      title: now?.title ?? row.title,
      options: now?.options ?? row.options,
      /** How many of these the buyer can have. */
      given: stock?.given ?? 0,
      comesOn: stock?.comesOn ?? null,
      waiting: stock?.waiting ?? 0,
    };
  });
  return { order, code, currency: market.currency, market, lines };
});
export type CartNow = Effect.Success<ReturnType<typeof readCart>>;
export type CartLine = CartNow["lines"][number];

/** What can be bought of a cart now: as many of each thing as there are. */
const buyable = ({ lines }: Pick<CartNow, "lines">) =>
  lines.flatMap(({ offered, given, note, comesOn, waiting }) =>
    offered && given > 0 ? [{ ...offered, quantity: given, note, comesOn, waiting }] : [],
  );

/** The code of a cart, with what is wrong with it for things of this price. */
const codeOf = Effect.fnUntraced(function* (
  { code: name, currency, market, order }: Pick<CartNow, "code" | "currency" | "market" | "order">,
  things: ReturnType<typeof buyable>,
  buyer?: string | null,
) {
  if (name === null) return { name, promotionId: null, takes: null, problem: null };
  const { sql } = yield* Database;
  const [code = null] = yield* findCodes(
    sql`code = ${name} AND market = ${market.id} AND currency = ${currency}`,
    order,
  );
  const wrongGroup = code?.group && !(yield* buyerGroups(buyer)).has(code.group);
  const combined = !code?.combineWithLists && things.some((item) => item.list !== null);
  const problem =
    problemOf(code, priceOfThings(things), yield* Clock.currentTimeMillis) ??
    (wrongGroup || combined ? { is: "ineligible" as const } : null);
  const promotionId = !problem && code ? code.id : null;
  return { name, promotionId, takes: problem ? null : (code?.takes ?? null), problem };
});

export const priceCart = Effect.fnUntraced(function* (cart: CartNow, buyer?: string | null) {
  const things = buyable(cart);
  const code = yield* codeOf(cart, things, buyer);
  return { things, code, ...totalsOf(things, code.takes) };
});
