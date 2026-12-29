import { expect, it } from "vitest";

import {
  forBuyers,
  type Availability,
  type Market,
} from "../../../src/shop/products/availability.ts";

const britain: Market = { id: "default", name: "GBP", currency: "GBP", countries: ["GB"] };
const ireland: Market = { id: "ie", name: "Ireland", currency: "EUR", countries: ["IE"] };
const variant = (
  name: string,
  state: Availability["stock"]["state"],
  pricedIn: readonly string[] = ["default"],
): Availability => ({
  product: "tee",
  variant: name,
  options: { Size: name },
  isPublished: true,
  pricedIn,
  stock: { state, item: name, name, units: 1 },
  buyableIn: state === "available" ? pricedIn : [],
});

it("sends staff to the stock item only if a single one is in the way", () => {
  expect(forBuyers([variant("S", "uncounted")], [britain])).toEqual({
    kind: "blocked",
    by: "uncounted",
    isUnpriced: false,
    item: "S",
  });
  expect(forBuyers([variant("S", "sold_out"), variant("M", "sold_out")], [britain])).toEqual({
    kind: "blocked",
    by: "sold_out",
    isUnpriced: false,
    item: null,
  });
  expect(forBuyers([variant("S", "sold_out"), variant("M", "held")], [britain])).toEqual({
    kind: "blocked",
    by: "several",
    isUnpriced: false,
    item: null,
  });
});

it("blames the price in a market that has none, and the stock only where there is a price", () => {
  const tee = [variant("S", "available"), variant("M", "sold_out")];
  expect(forBuyers(tee, [ireland])).toMatchObject({ kind: "blocked", by: "several" });
  expect(forBuyers([variant("S", "available")], [ireland])).toEqual({
    kind: "blocked",
    by: "unpriced",
    isUnpriced: true,
    item: null,
  });
  expect(forBuyers(tee, [britain, ireland])).toEqual({
    kind: "buyable",
    variants: 1,
    of: 2,
    unpriced: [ireland],
  });
});

it("names the missing price beside the stock, because counting alone doesn't sell it there", () => {
  const uncounted = variant("S", "uncounted");
  expect(forBuyers([uncounted], [ireland])).toEqual({
    kind: "blocked",
    by: "uncounted",
    isUnpriced: true,
    item: "S",
  });
  expect(forBuyers([uncounted], [britain, ireland])).toMatchObject({ isUnpriced: false });
  const priced = variant("M", "uncounted", ["default", "ie"]);
  expect(forBuyers([uncounted, priced], [ireland])).toMatchObject({
    by: "several",
    isUnpriced: false,
  });
});

it("ignores a size that staff took out of the published product", () => {
  const old = { ...variant("XL", "sold_out"), isPublished: false };
  expect(forBuyers([variant("S", "available"), old], [britain])).toMatchObject({
    variants: 1,
    of: 1,
  });
  expect(forBuyers([old], [britain])).toEqual({ kind: "unpublished" });
});
