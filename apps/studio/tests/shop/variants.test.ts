import { expect, it } from "vitest";

import type { Item } from "../../src/fields/values.ts";
import {
  addMissing,
  addValue,
  missingIn,
  nameOfVariant,
  hasLost,
  removeChoice,
  restorePrices,
  setPicture,
} from "../../src/shop/products/variants.ts";

const jumper: Item = { id: "first", options: [], price: { $money: [9000, "GBP"] }, sku: "JU" };
const names = (variants: readonly Item[]) => variants.map(nameOfVariant);
const inSizesAndColours = ["Moss", "Rust"].reduce<readonly Item[]>(
  (made, colour) => addValue(made, "Colour", colour),
  ["S", "M"].reduce<readonly Item[]>((made, size) => addValue(made, "Size", size), [jumper]),
);

it("makes a variant of each size in each colour, and leaves the first one its stock", () => {
  expect(names(inSizesAndColours)).toEqual(["S, Moss", "S, Rust", "M, Moss", "M, Rust"]);
  expect(inSizesAndColours[0]).toMatchObject({ id: "first", sku: "JU" });
  expect(new Set(inSizesAndColours.map(({ id }) => id)).size).toBe(4);
  // A buyer pays the same for a new one until staff say something else.
  expect(inSizesAndColours[3]).toMatchObject({ price: { $money: [9000, "GBP"] }, sku: null });
  expect(names(removeChoice(inSizesAndColours, "Colour"))).toEqual(["S", "M"]);
});

it("gives the picture of a colour to the next size", () => {
  const rust = { $image: { id: "rust" } };
  const pictured = setPicture(inSizesAndColours, "Colour", "Rust", rust);
  const larger = addValue(pictured, "Size", "L");
  expect(larger.slice(4).map((one) => [nameOfVariant(one), one["image"]])).toEqual([
    ["L, Moss", null],
    ["L, Rust", rust],
  ]);
});

it("offers again what somebody removed, in its place", () => {
  const without = inSizesAndColours.filter((one) => nameOfVariant(one) !== "S, Rust");
  const [missing = []] = missingIn(without);
  expect(names(addMissing(without, missing))).toEqual(names(inSizesAndColours));
});

it("brings back the prices that one for all wrote over", () => {
  const price = (minor: number) => ({ $money: [minor, "GBP"] });
  const before = inSizesAndColours.map((one, index) => ({ ...one, price: price(index) }));
  const all = before.map((one) => ({ ...one, price: price(3000), sku: "NEW" }));
  expect(hasLost(before, all, "price")).toBe(true);
  // Another size came since, and it keeps its price.
  const undone = restorePrices(addValue(all, "Size", "L"), before, "price");
  expect(undone.map((one) => one["price"])).toEqual([0, 1, 2, 3, 3000, 3000].map(price));
  expect(undone[0]).toMatchObject({ sku: "NEW" });
});
