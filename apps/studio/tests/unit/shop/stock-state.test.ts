import { expect, it } from "vitest";

import { missingOf, stateOf } from "../../../src/shop/stock/state.ts";

const jumper = {
  free: 0,
  held: 0,
  advance: 0,
  sells: 0,
  isCounted: true,
  isLow: true,
  variants: [{ variant: "S", product: "jumper", units: 1, isOnSale: true }],
};
/** A supplier sends four, and buyers can order them before that. */
const onOrder = { ...jumper, advance: 4, sells: 4 };

it("doesn't call an item sold out or short while a delivery covers what buyers order", () => {
  expect(stateOf(jumper)).toBe("soldOut");
  expect(stateOf(onOrder)).toBe("advance");
  expect(stateOf({ ...onOrder, free: -2 })).toBe("advance");
  expect(stateOf({ ...onOrder, free: -2, held: 2 })).toBe("allHeld");
  expect(stateOf({ ...onOrder, free: -4 })).toBe("soldOut");
});

it("says what is missing only beyond the delivery, also while that is late", () => {
  const late = { ...onOrder, advance: 0, free: -2 };
  expect(stateOf(late)).toBe("soldOut");
  expect(missingOf(late)).toBe(0);
  const oversold = { ...onOrder, free: -5 };
  expect(stateOf(oversold)).toBe("short");
  expect(missingOf(oversold)).toBe(1);
});

it("tells an item without a count from an empty one", () => {
  expect(stateOf({ ...jumper, isCounted: false })).toBe("uncounted");
});
