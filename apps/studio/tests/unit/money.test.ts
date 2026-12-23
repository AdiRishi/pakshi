import { expect, it } from "vitest";

import { decimalInput, moneyInput, parseDecimal, parseMoney } from "../../src/money.ts";

it.each([
  ["8.50", "GBP", 850],
  ["8,5", "EUR", 850],
  ["1 200", "EUR", 120_000],
  ["0.29", "GBP", 29],
  ["1100", "JPY", 1100],
  ["1.5", "KWD", 1500],
])("reads %j in %s as %i minor units", (typed, currency, amount) => {
  expect(parseMoney(typed, currency)).toBe(amount);
});

it.each([
  ["1,200", "GBP"],
  ["8.505", "GBP"],
  ["11.50", "JPY"],
  ["-5", "GBP"],
  ["", "GBP"],
  ["99999999999999999", "GBP"],
])("refuses %j in %s", (typed, currency) => {
  expect(parseMoney(typed, currency)).toBeUndefined();
});

it.each([
  [850, "GBP", "8.50"],
  [5, "GBP", "0.05"],
  [1400, "GBP", "14"],
  [1100, "JPY", "1100"],
])("writes %i in %s as %j", (amount, currency, text) => {
  expect(moneyInput(amount, currency)).toBe(text);
});

it("keeps a tax rate exact through an edit", () => {
  expect(decimalInput(550, 2)).toBe("5.5");
  expect(parseDecimal("5.5", 2)).toBe(550);
});
