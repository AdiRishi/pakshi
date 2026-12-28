import type { WireMoney } from "@repo/definition/wire";
import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";

export const minorOf = Effect.fnUntraced(function* (
  { $money: [minorUnits, currency] }: WireMoney,
  expected?: string,
) {
  const wanted = expected ?? (yield* shopOfSite).currency;
  if (currency === wanted && minorUnits >= 0) return minorUnits;
  return yield* staffRefusal("invalid", forStaff.said("price.wrong", { currency: wanted }));
});
export const maybeMinor = (amount: WireMoney | null, expected?: string) =>
  amount === null ? Effect.succeed(null) : minorOf(amount, expected);
