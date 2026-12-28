import { wireMoney } from "@repo/definition/wire";
import type { Money } from "@repo/module/site";

import type { SiteCall } from "../calling/calls.ts";
import type { Decoded } from "../data/decode.ts";
import type { Scope } from "../scope.ts";

type PricingCall = Extract<SiteCall, { readonly _tag: `pricing.${string}` }>;
declare const contracts: {
  [Call in PricingCall as Call["_tag"]]: {
    input: Decoded<Call["payloadSchema"]["Encoded"]>;
    output: Decoded<Call["successSchema"]["Encoded"]>;
  };
};

// As in the staff client, the spread makes TypeScript emit plain types instead of the RPC schemas.
const operations = () => ({ ...contracts });
type Calls = ReturnType<typeof operations>;
type Method<Name extends keyof Calls> = (
  input: Calls[Name]["input"],
) => Promise<Calls[Name]["output"]>;

export type Markets = Calls["pricing.markets"]["output"];

export interface Pricing {
  /** Use revision zero to add a market. Configure payment collection separately for each currency. */
  readonly saveMarket: Method<"pricing.save_market">;
  lists(market: string): Promise<Calls["pricing.lists"]["output"]>;
  /** Set regular or scheduled prices for everyone or an account group. Times are UTC milliseconds, until exclusive. */
  readonly saveList: Method<"pricing.save_list">;
  readonly promotions: Method<"pricing.promotions">;
  /** A code applies once per cart. Set combineWithLists to allow an extra discount on list prices. */
  readonly savePromotion: Method<"pricing.save_promotion">;
  readonly archivePromotion: Method<"pricing.archive_promotion">;
  /** The accepted quote stays in the order currency after changes to current offers. */
  quote(order: string): Promise<Calls["pricing.quote"]["output"]>;
  readonly prices: Method<"pricing.prices">;
  /** Write the regular prices as a batch. A stale previous price rejects the whole change. */
  readonly setPrices: Method<"pricing.set_prices">;
}

const amount = (money: Money | null) => money && wireMoney(money.minorUnits, money.currency);
const change = ({ from, to }: { readonly from: Money | null; readonly to: Money | null }) => ({
  from: amount(from),
  to: amount(to),
});

export const pricingClient = ({ ask }: Scope): Pricing => ({
  saveMarket: (market) => ask("pricing.save_market", market),
  lists: (market: string) => ask("pricing.lists", { market }),
  saveList: ({ prices, ...settings }) =>
    ask("pricing.save_list", {
      ...settings,
      prices: prices.map(({ variant, price }) => ({
        variant,
        price: wireMoney(price.minorUnits, price.currency),
      })),
    }),
  promotions: (options) => ask("pricing.promotions", options),
  savePromotion: ({ takes, least, ...settings }) =>
    ask("pricing.save_promotion", {
      ...settings,
      least: amount(least),
      takes:
        "amount" in takes
          ? { amount: wireMoney(takes.amount.minorUnits, takes.amount.currency) }
          : takes,
    }),
  archivePromotion: ({ id, revision }) => ask("pricing.archive_promotion", { id, revision }),
  quote: (order: string) => ask("pricing.quote", { order }),
  prices: (options) => ask("pricing.prices", options),
  setPrices: ({ market, changes }) =>
    ask("pricing.set_prices", {
      market,
      changes: changes.map(({ variant, product, price, recommended }) => ({
        variant,
        product,
        ...(price && { price: change(price) }),
        ...(recommended && { recommended: change(recommended) }),
      })),
    }),
});
