import { expect, it } from "vitest";

import { moneyInput, parseMoney } from "../../src/money.ts";

it.each([
  [850, "GBP", "8.50"],
  [5, "GBP", "0.05"],
  [1100, "JPY", "1100"],
  [1500, "KWD", "1.500"],
])("shows %i %s as %s and reads it back", (amount, currency, text) => {
  expect(moneyInput(amount, currency)).toBe(text);
  expect(parseMoney(text, currency)).toBe(amount);
});

it.each([
  ["1,200", "GBP"],
  ["11.50", "JPY"],
])("refuses %s %s instead of guessing the amount", (typed, currency) => {
  expect(parseMoney(typed, currency)).toBeUndefined();
});
