import { expect, it } from "vitest";

import type { Item } from "../../../src/fields/values.ts";
import {
  addMissing,
  addValue,
  missingIn,
  nameOfVariant,
  addedTo,
  removeChoice,
  setPicture,
} from "../../../src/shop/products/variants.ts";

const jumper: Item = { id: "first", options: [], sku: "JU" };
const names = (variants: readonly Item[]) => variants.map(nameOfVariant);
const inSizesAndColours = ["Moss", "Rust"].reduce<readonly Item[]>(
  (made, colour) => addValue(made, "Colour", colour),
  ["S", "M"].reduce<readonly Item[]>((made, size) => addValue(made, "Size", size), [jumper]),
);

it("makes a variant of each size in each colour, and leaves the first one its stock", () => {
  expect(names(inSizesAndColours)).toEqual(["S, Moss", "S, Rust", "M, Moss", "M, Rust"]);
  expect(inSizesAndColours[0]).toMatchObject({ id: "first", sku: "JU" });
  expect(new Set(inSizesAndColours.map(({ id }) => id)).size).toBe(4);
  expect(inSizesAndColours[3]).toMatchObject({ sku: null });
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

it("takes the price of the same colour when adding a size", () => {
  const larger = addValue(inSizesAndColours, "Size", "L");
  const byId = new Map(larger.map((one) => [one.id, nameOfVariant(one)]));
  expect(
    addedTo(inSizesAndColours, larger).map(([id, like]) => [byId.get(id), byId.get(like)]),
  ).toEqual([
    ["L, Moss", "S, Moss"],
    ["L, Rust", "S, Rust"],
  ]);
});
