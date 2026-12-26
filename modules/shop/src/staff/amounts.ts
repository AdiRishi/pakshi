import type { WireMoney } from "@repo/definition/wire";
import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";

/** An amount in the currency of the shop, which is the only one that anything costs here. */
export const minorOf = Effect.fnUntraced(function* ({ $money: [minorUnits, currency] }: WireMoney) {
  const shop = yield* shopOfSite;
  if (currency === shop.currency && minorUnits >= 0) return minorUnits;
  return yield* staffRefusal("invalid", forStaff.said("price.wrong", { currency: shop.currency }));
});
export const maybeMinor = (amount: WireMoney | null) =>
  amount === null ? Effect.succeed(null) : minorOf(amount);
