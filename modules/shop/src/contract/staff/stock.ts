import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Options } from "../index.ts";
import { Cursor, Text, Time } from "./shared.ts";

/** `crypto.randomUUID()`, made when the dialog opens, so that two clicks do it a single time. */
const once = Schema.NonEmptyString;

const Stock = Schema.Struct({
  product: Schema.String,
  variant: Schema.String,
  /** Of the product and the variant, as visitors see them now. Empty for one that isn't on sale. */
  title: Schema.String,
  options: Options,
  isOnSale: Schema.Boolean,
  /** Whether staff have ever said how many there are. Until then nobody can buy it. */
  isCounted: Schema.Boolean,
  /** How many can be sold. `null` for something that nobody counts and that never runs out. */
  stock: Schema.NullOr(Schema.Int),
  /** How many of these are kept for people who are paying now. */
  held: Schema.Int,
  /** How many are sold and wait to be sent. `stock` doesn't have them any more. */
  toSend: Schema.Int,
});

export const stockBatch = (limit: number) => ({
  once,
  changes: Schema.Array(
    Schema.Struct({
      product: Schema.String,
      variant: Schema.String,
      from: Schema.NullOr(Schema.Int),
      to: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(limit)),
});

/** How many there are of each variant. */
export const StockCalls = calls(
  /**
   * The stock of the variants of these products. One that was never published or counted isn't in
   * it, and its stock is 0.
   */
  call("shop.stock", {
    input: { products: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
    output: Schema.Array(Stock),
    staff: { can: "stock.edit" },
    reads: true,
  }),
  /**
   * Corrects the stock. `from` is the number that the person saw, and only the difference counts, so
   * nothing is lost when somebody buys one in the meantime. It is refused with `condition` if fewer
   * than none would be left.
   */
  call("shop.change_stock", {
    input: stockBatch(100),
    output: Schema.Null,
    staff: { can: "stock.edit" },
    thing: "stock",
  }),
  /**
   * What nobody can buy, or soon can't: the variants on sale that staff haven't counted yet, and then
   * those of which at most this many are left, the fewest first.
   */
  call("shop.low_stock", {
    input: { atMost: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), cursor: Cursor },
    output: Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          ...Stock.fields,
          stock: Schema.Int,
        }),
      ),
      nextCursor: Cursor,
    }),
    staff: { can: "stock.edit" },
    reads: true,
  }),
  /** Who corrected the stock of a variant, the newest first and at most 50. */
  call("shop.stock_changes", {
    input: { variant: Schema.String },
    output: Schema.Array(
      Schema.Struct({ from: Stock.fields.stock, to: Stock.fields.stock, at: Time, by: Text }),
    ),
    staff: { can: "stock.edit" },
    reads: true,
  }),
);
