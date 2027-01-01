import { expect, it } from "vitest";

import { amountReader, moneyText, readDecimal } from "../../src/values.ts";

it.each([
  ["12.50", 12.5, 1250],
  ["12,5", 12.5, 1250],
  ["1 250", 1250, 125_000],
  ["1’250.5", 1250.5, 125_050],
  ["1,250.50", 1250.5, 125_050],
  ["1.250,50", 1250.5, 125_050],
  ["1,250,000", 1_250_000, 125_000_000],
  ["١٬٢٥٠٫٥٠", 1250.5, 125_050],
  ["1,23,456.78", 123_456.78, 12_345_678],
  ["12,34,567", 1_234_567, 123_456_700],
])("reads %s as %s or %i minor units", (text, value, units) => {
  expect(readDecimal(text, 2)).toEqual({ value, units });
});

it.each([
  ["1,250", "en-GB", 125_000],
  ["1.250", "de", 125_000],
  ["12,345", "hi", 1_234_500],
])("recognizes the thousands separator in %s for %s", (text, language, units) => {
  expect(readDecimal(text, 2, language)?.units).toBe(units);
});

it.each([
  ["1.250", "en-GB"],
  ["1,250", "de"],
  ["1,250", "fr"],
  ["0,125", "en-GB"],
])("rejects %s as a three-place fraction for %s", (text, language) => {
  expect(readDecimal(text, 2, language)).toBeUndefined();
});

it.each(["1,250", "12.505", "nope", "", "1,25,0.5", "1,23,45", "1.23.456", "12.", "1.2.3"])(
  "rejects ambiguous or malformed input %j without a locale",
  (text) => {
    expect(readDecimal(text, 2)).toBeUndefined();
  },
);

it.each([
  ["INR", "en-IN", 12_345_678],
  ["GBP", "en-GB", 125_050],
  ["AUD", "en", 125_050],
  ["USD", "fr", 125_050],
  ["MUR", "en-MU", 125_050],
  ["JPY", "en-GB", 4_999],
  ["KWD", "fr", 1_250],
  ["AED", "ar-EG", 125_050],
  ["XOF", "fr", 4_999],
])("reads back the %s amount that Pakshi writes for %s", (currency, language, units) => {
  expect(amountReader(currency, language)(moneyText(units, currency, language))).toBe(units);
});

it("accepts a rupee price with any of its marks and no other currency", () => {
  const read = amountReader("INR", "en-IN");
  for (const price of ["₹4,999", "Rs. 4,999", "4,999 inr", "4999"])
    expect(read(price)).toBe(499_900);
  for (const price of ["£4,999", "$4,999", "USD 4,999"]) expect(read(price)).toBeUndefined();
  expect(amountReader("USD", "en")("A$12")).toBeUndefined();
});

it("leaves ₹4,999 unread when nobody says which language it is in", () => {
  expect(amountReader("INR")("₹4,999")).toBeUndefined();
  expect(amountReader("INR")("₹1,23,456.78")).toBe(12_345_678);
});
