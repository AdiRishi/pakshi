import { WireMoney } from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(100));
export const Market = Schema.Struct({
  id: Name,
  name: Name,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  countries: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type Market = typeof Market.Type;

const PriceList = Schema.Struct({
  id: Name,
  name: Name,
  market: Name,
  revision: Market.fields.revision,
  group: Schema.NullOr(Name),
  from: Schema.NullOr(Schema.Int),
  until: Schema.NullOr(Schema.Int),
  prices: Schema.Array(Schema.Struct({ variant: Name, price: WireMoney })).check(
    Schema.isMaxLength(1000),
  ),
});

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

export const Code = Schema.Struct({
  /** In capitals. People type it in any way. */
  code: Schema.NonEmptyString.check(Schema.isMaxLength(50)),
  takes: Schema.Union([
    Schema.Struct({ percent: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })) }),
    Schema.Struct({ amount: WireMoney }),
  ]),
  /** What the things have to cost before the code. */
  least: Schema.NullOr(WireMoney),
  from: Schema.NullOr(Schema.Int),
  until: Schema.NullOr(Schema.Int),
  /** How many orders can use it. */
  most: Schema.NullOr(Count),
});

const Promotion = Schema.Struct({
  ...Code.fields,
  id: Name,
  revision: Market.fields.revision,
  market: Name,
  group: Schema.NullOr(Name),
  combineWithLists: Schema.Boolean,
});

const Changed = Schema.Struct({ from: Schema.NullOr(WireMoney), to: Schema.NullOr(WireMoney) });
export const priceChanges = Schema.Array(
  Schema.Struct({
    product: Schema.String,
    variant: Schema.String,
    price: Schema.optionalKey(Changed),
    recommended: Schema.optionalKey(Changed),
  }),
).check(Schema.isMinLength(1), Schema.isMaxLength(1000));
export const products = Schema.Array(Schema.String).check(Schema.isMaxLength(100));
const editing = { business: true, staff: { can: "prices.edit" } } as const;

export const pricing = contract("pricing", {
  operations: {
    markets: operation({
      says: "List the markets buyers can choose and the countries each one serves.",
      input: {},
      output: Schema.Array(Market),
      who: { visitor: true, business: true, staff: { can: "any staff" } },
      reads: true,
    }),
    save_market: operation({
      says: "Add a market with revision zero or update its name and destinations at the revision shown.",
      input: Market.fields,
      output: Market,
      who: editing,
    }),
    lists: operation({
      says: "Read regular and scheduled price lists for this market.",
      input: { market: Name },
      output: Schema.Array(PriceList),
      who: editing,
      reads: true,
    }),
    save_list: operation({
      says: "Replace a list at its current revision. Only a lower eligible price applies. An empty list ends the offer.",
      input: PriceList.fields,
      output: PriceList,
      who: editing,
    }),
    promotions: operation({
      says: "List promotion codes in a market, with eligibility and current usage.",
      input: { market: Name, search: Schema.String, cursor: Schema.NullOr(Schema.String) },
      output: Schema.Struct({
        items: Schema.Array(
          Schema.Struct({
            ...Promotion.fields,
            used: Schema.Int,
            standing: Schema.Literals(["works", "not_yet", "over", "used_up"]),
          }),
        ),
        nextCursor: Schema.NullOr(Schema.String),
      }),
      who: editing,
      reads: true,
    }),
    save_promotion: operation({
      says: "Create a campaign with revision zero or update its terms. Codes apply to one market.",
      input: Promotion.fields,
      output: Schema.Null,
      who: editing,
    }),
    archive_promotion: operation({
      says: "Retire a promotion without transferring earlier redemptions when its code is reused.",
      input: { id: Name, revision: Market.fields.revision },
      output: Schema.Void,
      who: editing,
    }),
    quote: operation({
      says: "Read the prices and discount accepted on a placed order, including after cancellation.",
      input: { order: Name },
      output: Schema.NullOr(
        Schema.Struct({
          id: Schema.String,
          acceptedAt: Schema.Int,
          market: Schema.String,
          promotion: Schema.NullOr(
            Schema.Struct({ id: Schema.String, code: Schema.String, discount: WireMoney }),
          ),
          lines: Schema.Array(
            Schema.Struct({
              variant: Schema.String,
              list: Schema.NullOr(Schema.String),
              quantity: Schema.Int,
              price: WireMoney,
              total: WireMoney,
            }),
          ),
          delivery: WireMoney,
          fee: WireMoney,
          total: WireMoney,
        }),
      ),
      who: { business: true, staff: { can: "orders.edit" } },
      reads: true,
    }),
    prices: operation({
      says: "Read the regular variant prices in a market before special offers.",
      input: { market: Name, products },
      output: Schema.Array(
        Schema.Struct({
          product: Schema.String,
          variant: Schema.String,
          isOnSale: Schema.Boolean,
          price: Schema.NullOr(WireMoney),
          recommended: Schema.NullOr(WireMoney),
        }),
      ),
      who: editing,
      reads: true,
    }),
    set_prices: operation({
      says: "Change variant prices together if none have changed since the last read.",
      input: { market: Name, changes: priceChanges },
      output: Schema.Null,
      who: editing,
      thing: "price",
    }),
  },
});
