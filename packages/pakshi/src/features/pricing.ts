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
  /** Whether buyers in each country of every market can order, and what is still missing. */
  readiness(): Promise<Calls["pricing.readiness"]["output"]>;
  /** Closes a market to buyers, or opens it again. Their carts go back to the default market. */
  readonly openMarket: Method<"pricing.open_market">;
  /** The customer groups that a list or a promotion can be for. */
  groups(): Promise<Calls["pricing.groups"]["output"]>;
  /** Published variants with their regular price in a market, or only those that lack one there. */
  readonly variants: Method<"pricing.variants">;
  /** Those of one market, or of all of them. */
  lists(market?: string): Promise<Calls["pricing.lists"]["output"]>;
  /** Set regular or scheduled prices for everyone or an account group. Times are UTC milliseconds, until exclusive. */
  readonly saveList: Method<"pricing.save_list">;
  readonly archiveList: Method<"pricing.archive_list">;
  readonly promotions: Method<"pricing.promotions">;
  promotion(id: string): Promise<Calls["pricing.promotion"]["output"]>;
  /**
   * A code applies once per cart. Set combineWithLists to allow an extra discount on list prices. The code
   * of a campaign never changes: save a new one with `replaces` to go on under another.
   */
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
  readiness: () => ask("pricing.readiness", {}),
  openMarket: (options) => ask("pricing.open_market", options),
  groups: () => ask("pricing.groups", {}),
  variants: (options) => ask("pricing.variants", options),
  lists: (market) => ask("pricing.lists", market === undefined ? {} : { market }),
  saveList: ({ prices, ...settings }) =>
    ask("pricing.save_list", {
      ...settings,
      prices: prices.map(({ variant, price }) => ({
        variant,
        price: wireMoney(price.minorUnits, price.currency),
      })),
    }),
  archiveList: ({ id, revision }) => ask("pricing.archive_list", { id, revision }),
  promotion: (id) => ask("pricing.promotion", { id }),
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
