import { expect, it } from "vitest";

import { readDecimal } from "../../src/values/amounts.ts";

it.each([
  ["12.50", 1250],
  ["12,5", 1250],
  ["1 250", 125_000],
  ["1’250.5", 125_050],
  ["1,250.50", 125_050],
  ["1.250,50", 125_050],
  ["1,250,000", 125_000_000],
  ["١٬٢٥٠٫٥٠", 125_050],
])("reads %s as people mean it", (text, units) => {
  expect(readDecimal(text, 2)?.units).toBe(units);
});

it.each([
  ["1,250", "en-GB", 125_000],
  ["1.250", "de", 125_000],
  ["12,345", "hi", 1_234_500],
  // Here each sign stands before the decimals, and there are too many of those.
  ["1.250", "en-GB", undefined],
  ["1,250", "de", undefined],
  ["1,250", "fr", undefined],
  ["0,125", "en-GB", undefined],
])("reads %s as people who read %s mean it", (text, language, units) => {
  expect(readDecimal(text, 2, language)?.units).toBe(units);
});

it.each(["1,250", "12.505", "nope", "", "1,25,0.5", "12.", "1.2.3"])(
  "refuses %j instead of guessing",
  (text) => {
    expect(readDecimal(text, 2)).toBeUndefined();
  },
);
