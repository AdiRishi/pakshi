import { expect, it } from "vitest";

import { converted, type Round } from "../../../src/settings/markets/converted.ts";
import {
  listsBeside,
  percentBelow,
  priceAt,
  type PriceList,
  reducedBy,
} from "../../../src/shop/pricing/rules.ts";

const [friday, saturday, monday] = [
  Date.UTC(2027, 0, 1),
  Date.UTC(2027, 0, 2),
  Date.UTC(2027, 0, 4),
] as const;
const listOf = (list: Partial<PriceList> & Pick<PriceList, "id">, price: number): PriceList => ({
  name: list.id,
  market: "default",
  revision: 1,
  group: null,
  from: null,
  until: null,
  prices: [{ variant: "tee", price: { $money: [price, "GBP"] } }],
  ...list,
});
const trade = listOf({ id: "trade", group: "wholesale" }, 1080);
const weekend = listOf({ id: "weekend", from: saturday, until: monday }, 900);
const lists = [trade, weekend];

it("shows each buyer the lowest price that the shop would charge at that moment", () => {
  const paid = (group: string | null, at: number) =>
    priceAt("tee", 1800, { lists, group, at }).price;
  expect(paid(null, friday)).toBe(1800);
  expect(paid("wholesale", friday)).toBe(1080);
  expect(paid("wholesale", saturday)).toBe(900);
  // The end is the first moment without the sale.
  expect(paid(null, monday - 1)).toBe(900);
  expect(paid(null, monday)).toBe(1800);
  expect(priceAt("tee", 800, { lists, group: null, at: saturday })).toEqual({
    list: null,
    price: 800,
  });
});

it("warns only about lists that can meet, in the same market and at the same time", () => {
  const beside = (list: PriceList) => listsBeside(list, [...lists, list], friday);
  expect(beside(weekend)).toEqual([{ list: trade, shared: 1 }]);
  expect(beside(listOf({ id: "earlier", until: saturday }, 500))).toEqual([
    { list: trade, shared: 1 },
  ]);
  expect(beside(listOf({ id: "elsewhere", market: "ie" }, 500))).toEqual([]);
});

it("starts prices of another currency without losing any money to the rate or the rounding", () => {
  const to = (price: number, rate: number, round: Round, currency = "EUR") =>
    converted([price, "GBP"], rate, { currency, round });
  expect(to(2000, 1.17, "exact")).toBe(2340);
  expect(to(2000, 1.17, "whole")).toBe(2400);
  expect(to(2000, 1.17, "under")).toBe(2399);
  expect(to(2000, 1.25, "under")).toBe(2599);
  // A yen has no smaller unit.
  expect(to(2000, 190, "whole", "JPY")).toBe(3800);
  // A dinar has a thousand.
  expect(to(2340, 1, "exact", "KWD")).toBe(23_400);
  expect(to(2340, 1, "under", "KWD")).toBe(23_999);
  expect(to(1, 1_000_000_000.000_001, "exact")).toBe(1_000_000_001);
});

it("has no price for a rate that makes one too large, also if only rounding it does", () => {
  const most = Number.MAX_SAFE_INTEGER;
  const to = (price: number, rate: number, round: Round) =>
    converted([price, "GBP"], rate, { currency: "EUR", round });
  expect(to(most, 1, "exact")).toBe(most);
  expect(to(most, 1, "whole")).toBeUndefined();
  expect(to(most, 1, "under")).toBeUndefined();
  expect(to(most, 1.000_001, "exact")).toBeUndefined();
  expect(to(most - 191, 1, "whole")).toBe(9_007_199_254_740_800);
});

it("rounds half a percent up, and takes off as much as the shop does", () => {
  // 45.5 percent, which a fraction of JavaScript makes a little less.
  expect(percentBelow(109, 200)).toBe(46);
  expect(percentBelow(200, 300)).toBe(33);
  expect(percentBelow(0, 0)).toBe(0);
  expect(reducedBy(15, 333)).toBe(283);
});
