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

const IncludedTax = Schema.NullOr(
  Schema.Array(Schema.Struct({ name: Schema.String, percent: Schema.Finite })),
);

const included = {
  /** A provider calculates the amount at checkout. An empty list then means no fixed rate. */
  provider: Schema.optionalKey(Schema.Struct({ id: Schema.String, title: Schema.String })),
  /** Null when tax cannot be calculated, empty when no tax applies or a provider quotes it. */
  tax: IncludedTax,
};

/** Whether buyers in one country of a market can order. */
const Reach = Schema.Struct({
  country: Schema.String,
  /** `part` if a delivery only goes to some of it, and `collect` if buyers can only come for the order. */
  delivery: Schema.Literals(["all", "part", "collect", "none"]),
  ...included,
  /** Where the shop collects a tax of its own in the country, such as Washington. */
  regions: Schema.Array(
    Schema.Struct({
      /** Whose rates count there, such as "US-WA". */
      place: Schema.String,
      /** In words, such as "Washington, United States". */
      name: Schema.String,
      ...included,
    }),
  ),
  /** Whether buyers somewhere in it can order. */
  isServed: Schema.Boolean,
});

const Readiness = Schema.Struct({
  ...Market.fields,
  /** Buyers can choose it. */
  isOpen: Schema.Boolean,
  /** `partly` if buyers in some of its countries, or in a region without a tax rate, can't order. */
  state: Schema.Literals(["selling", "partly", "not_selling"]),
  /** How many published variants there are, and how many of them have a price in this market. */
  published: Schema.Int,
  priced: Schema.Int,
  countries: Schema.Array(Reach),
  /** `no_provider` if the site names no payment provider for the currency, and `no_keys` if it lacks the keys. */
  online: Schema.Literals(["works", "no_keys", "no_provider"]),
  /** Whether buyers can pay when the order arrives. */
  cash: Schema.Boolean,
});
export type Readiness = typeof Readiness.Type;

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
  /** Without it, one thing at a list price keeps the code from the whole cart. */
  combineWithLists: Schema.Boolean,
});
const standings = ["works", "not_yet", "over", "used_up"] as const;
const ShownPromotion = Schema.Struct({
  ...Promotion.fields,
  used: Schema.Int,
  standing: Schema.Literals(standings),
});
export type ShownPromotion = typeof ShownPromotion.Type;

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
    readiness: operation({
      says: "Whether buyers in each country of every market can order, and what is still missing: prices, a delivery, a tax rate or a way to pay.",
      input: {},
      output: Schema.Array(Readiness),
      waits: true,
      who: editing,
      reads: true,
    }),
    save_market: operation({
      says: "Add a market with revision zero or update its name and destinations at the revision shown.",
      input: Market.fields,
      output: Market,
      who: editing,
      thing: "market",
    }),
    open_market: operation({
      says: "Opens a market to buyers, or closes it. Carts in a closed market go back to the default one. Orders stay as they are.",
      input: { id: Name, revision: Market.fields.revision, isOpen: Schema.Boolean },
      output: Schema.Void,
      who: editing,
      thing: "market",
    }),
    groups: operation({
      says: "The customer groups that prices and promotions can be for, with how many people are in each.",
      input: {},
      output: Schema.Array(
        Schema.Struct({ id: Schema.String, name: Schema.String, people: Schema.Int }),
      ),
      who: editing,
      reads: true,
    }),
    variants: operation({
      says: "Published variants by name, with their regular price in a market and in the default one.",
      input: {
        market: Name,
        /** Words of a name, an option or a SKU. */
        search: Schema.NullOr(Schema.String),
        /** Only these, also if they aren't published any more. */
        ids: Schema.optionalKey(Schema.Array(Name).check(Schema.isMaxLength(1000))),
        /** Only those of this product. */
        product: Schema.optionalKey(Name),
        /** Only those without a price in this market. */
        unpriced: Schema.optionalKey(Schema.Boolean),
        limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
        cursor: Schema.NullOr(Schema.String),
      },
      output: Schema.Struct({
        items: Schema.Array(
          Schema.Struct({
            variant: Schema.String,
            product: Schema.String,
            title: Schema.String,
            options: Schema.Record(Schema.String, Schema.String),
            isPublished: Schema.Boolean,
            price: Schema.NullOr(WireMoney),
            usual: Schema.NullOr(WireMoney),
          }),
        ),
        nextCursor: Schema.NullOr(Schema.String),
      }),
      who: editing,
      reads: true,
    }),
    lists: operation({
      says: "Read regular and scheduled price lists, for one market or for all of them.",
      input: { market: Schema.optionalKey(Name) },
      output: Schema.Array(PriceList),
      who: editing,
      reads: true,
    }),
    save_list: operation({
      says: "Replace a list at its current revision. Only a lower eligible price applies. An empty list ends the offer.",
      input: PriceList.fields,
      output: PriceList,
      who: editing,
      thing: "price_list",
    }),
    archive_list: operation({
      says: "Retire a price list. Orders that had its prices keep them.",
      input: { id: Name, revision: Market.fields.revision },
      output: Schema.Void,
      who: editing,
      thing: "price_list",
    }),
    promotions: operation({
      says: "List promotion codes, with eligibility and current usage. The newest first.",
      input: {
        /** Without it, those of all markets. */
        market: Schema.optionalKey(Name),
        standing: Schema.optionalKey(Schema.Literals(standings)),
        /** The start of a code. */
        search: Schema.String,
        cursor: Schema.NullOr(Schema.String),
      },
      output: Schema.Struct({
        items: Schema.Array(ShownPromotion),
        nextCursor: Schema.NullOr(Schema.String),
      }),
      who: editing,
      reads: true,
    }),
    promotion: operation({
      says: "Read one promotion. `null` if it is archived.",
      input: { id: Name },
      output: Schema.NullOr(ShownPromotion),
      who: editing,
      reads: true,
    }),
    save_promotion: operation({
      says: "Create a campaign with revision zero or update its terms. Codes apply to one market. The code of a campaign never changes.",
      input: {
        ...Promotion.fields,
        /** Archives this one at the same moment, for a campaign that goes on under another code. */
        replaces: Schema.optionalKey(
          Schema.Struct({
            id: Name,
            revision: Market.fields.revision,
            /**
             * `remaining` gives the new campaign as many uses as the old one has left at that moment, and
             * `most` has to be `null`. It is refused if none are left. `new` takes the limit in `most`.
             */
            uses: Schema.Literals(["remaining", "new"]),
          }),
        ),
      },
      output: Schema.Null,
      who: editing,
      thing: "promotion",
    }),
    archive_promotion: operation({
      says: "Retire a promotion without transferring earlier redemptions when its code is reused.",
      input: { id: Name, revision: Market.fields.revision },
      output: Schema.Void,
      who: editing,
      thing: "promotion",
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
