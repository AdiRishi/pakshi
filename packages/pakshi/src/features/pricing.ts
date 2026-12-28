import { wireMoney } from "@repo/definition/wire";
import type { Input } from "@repo/module/contract";
import type { Money } from "@repo/module/site";

import type { SiteCall } from "../calling/calls.ts";
import type { Decoded } from "../data/decode.ts";
import type { Scope } from "../scope.ts";

type Settings<Name extends Extract<SiteCall["_tag"], `pricing.${string}`>> = Decoded<
  Input<SiteCall, Name>
>;
const amount = (money: Money | null) => money && wireMoney(money.minorUnits, money.currency);
const change = ({ from, to }: { readonly from: Money | null; readonly to: Money | null }) => ({
  from: amount(from),
  to: amount(to),
});

export const pricingClient = ({ ask }: Scope) => ({
  /** Use revision zero to add a market. Configure payment collection separately for each currency. */
  saveMarket: (market: Settings<"pricing.save_market">) => ask("pricing.save_market", market),
  lists: (market: string) => ask("pricing.lists", { market }),
  /** Set regular or scheduled prices for everyone or an account group. Times are UTC milliseconds, until exclusive. */
  saveList: ({ prices, ...settings }: Settings<"pricing.save_list">) =>
    ask("pricing.save_list", {
      ...settings,
      prices: prices.map(({ variant, price }) => ({
        variant,
        price: wireMoney(price.minorUnits, price.currency),
      })),
    }),
  prices: (options: Settings<"pricing.prices">) => ask("pricing.prices", options),
  /** Write the regular prices as a batch. A stale previous price rejects the whole change. */
  setPrices: ({ market, changes }: Settings<"pricing.set_prices">) =>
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
export type Pricing = ReturnType<typeof pricingClient>;
