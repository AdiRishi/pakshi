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
      who: { visitor: true, ...editing },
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
