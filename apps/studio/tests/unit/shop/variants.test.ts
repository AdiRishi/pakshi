import { expect, it } from "vitest";

import type { Item } from "../../../src/fields/values.ts";
import {
  addMissing,
  addValue,
  nameOfVariant,
  removeChoice,
  removeValue,
  renameChoice,
  restore,
  setPicture,
  variantGrid,
} from "../../../src/shop/products/variants.ts";

const jumper: Item = { id: "first", options: [], sku: "JU" };
const names = (variants: readonly Item[]) => variants.map(nameOfVariant);
const inSizesAndColours = ["Moss", "Rust"].reduce<readonly Item[]>(
  (made, colour) => addValue(made, "Colour", colour),
  ["S", "M"].reduce<readonly Item[]>((made, size) => addValue(made, "Size", size), [jumper]),
);

it("makes a variant of each size in each colour, and preserves the original SKU and variant ID", () => {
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

it("restores a removed size in the original colour order", () => {
  const variant = (id: string, size: string, colour: string): Item => ({
    id,
    options: [
      { id: "size", name: "Size", value: size },
      { id: "colour", name: "Colour", value: colour },
    ],
  });
  const remaining = [
    variant("sm", "S", "Moss"),
    variant("mm", "M", "Moss"),
    variant("mr", "M", "Rust"),
  ];
  const missing = variantGrid(remaining).shortcuts?.[0];
  if (!missing) throw new Error("Expected a shortcut for S, Rust.");
  expect(names(addMissing(remaining, missing))).toEqual([
    "S, Moss",
    "S, Rust",
    "M, Moss",
    "M, Rust",
  ]);
});

it("does not undo a size removal after the remaining choice was renamed", () => {
  const left = removeValue(inSizesAndColours, "Size", "M");
  const renamed = renameChoice(left, "Size", "Width");
  expect(restore(renamed, inSizesAndColours, left)).toEqual(renamed);
});

it("undoes removing a choice without losing a later SKU edit", () => {
  const left = removeChoice(inSizesAndColours, "Colour");
  const edited = left.map((one) => (one.id === "first" ? { ...one, sku: "JU-S" } : one));
  const restored = restore(edited, inSizesAndColours, left);
  expect(names(restored)).toEqual(["S, Moss", "S, Rust", "M, Moss", "M, Rust"]);
  expect(restored[0]).toMatchObject({ id: "first", sku: "JU-S" });
});

it("offers the missing colour and finish even when another pair reads the same with commas", () => {
  const style = (id: string, colour: string, finish: string): Item => ({
    id,
    options: [
      { id: "colour", name: "Colour", value: colour },
      { id: "finish", name: "Finish", value: finish },
    ],
  });
  const styles = [
    style("a", "Blue, Grey", "Matte"),
    style("b", "Blue", "Matte"),
    style("c", "Blue, Grey", "Grey, Matte"),
  ];
  expect(variantGrid(styles).shortcuts).toEqual([
    [
      { name: "Colour", value: "Blue" },
      { name: "Finish", value: "Grey, Matte" },
    ],
  ]);
});
