import { expect, it } from "vitest";

import {
  decimalText,
  editableAmount,
  editableNumber,
  moneyText,
  proportion,
  readAmount,
  readDecimal,
  sameNumberIn,
  shares,
  type Source,
  spreadsheetNumbers,
  timesComputedFactor,
  timesFactor,
  unitsIn,
} from "../../src/numbers.ts";

const on = (locale: string) => ({ source: "localized", locale }) as const;
const inFile = (locale?: string) => ({ source: "spreadsheet", locale }) as const;
const unitsOf = (
  text: string,
  currency: string,
  source: Exclude<Source, { source: "control" }>,
) => {
  const read = readAmount(text, { ...source, currency });
  return read.state === "valid" ? read.units : read.state;
};

it.each([
  ["1,250", "KWD", "en-GB", 1_250_000],
  ["1.250", "KWD", "en-GB", 1250],
  ["1,250", "KWD", "de-DE", 1250],
  ["1.250", "KWD", "de-DE", 1_250_000],
  ["1.250", "EUR", "de-AT", 125_000],
  ["1 250,500", "KWD", "fr-FR", 1_250_500],
  ["12,50", "GBP", "en-GB", 1250],
  ["12.50", "EUR", "fr-FR", 1250],
  ["1’250.50", "CHF", "de-CH", 125_050],
  ["₹1,23,456.78", "INR", "en-IN", 12_345_678],
  ["₹1,23,456.78", "INR", "en-GB", 12_345_678],
  ["Rs. 4,999", "INR", "en-IN", 499_900],
  ["Rs 1,250.50", "MUR", "en-MU", 125_050],
  ["4,999 inr", "INR", "en-IN", 499_900],
  ["١٬٢٥٠٫٥٠", "AED", "ar-EG", 125_050],
  ["1٬250", "KWD", "de-DE", 1_250_000],
  ["4\u00A0999\u00A0F\u202FCFA", "XOF", "fr", 4999],
  ["1,250", "JPY", "en-GB", 1250],
  ["0", "GBP", "en-GB", 0],
  ["90071992547409.91", "GBP", "en-GB", 9_007_199_254_740_991],
])("reads %s in %s on a page in %s as %i units", (text, currency, locale, units) => {
  expect(unitsOf(text, currency, on(locale))).toBe(units);
});

it.each([
  ["1,2,5,0", "GBP", "en-GB", "grouping"],
  ["1 2.50", "GBP", "en-GB", "grouping"],
  ["1,23,45", "GBP", "en-GB", "grouping"],
  ["12.505", "GBP", "en-GB", "precision"],
  ["1,250", "EUR", "de-DE", "precision"],
  ["12.5", "JPY", "en-GB", "precision"],
  ["-5", "GBP", "en-GB", "range"],
  ["90071992547409.92", "GBP", "en-GB", "range"],
  ["£4,999", "INR", "en-IN", "currency"],
  ["A$12", "USD", "en", "currency"],
  ["12²", "GBP", "en-GB", "characters"],
])("refuses %s in %s on a page in %s because of its %s", (text, currency, locale, why) => {
  expect(readAmount(text, { ...on(locale), currency })).toMatchObject({ state: "invalid", why });
});

it("tells an empty amount, a begun one and one with two meanings from a wrong one", () => {
  const state = (text: string, locale: string) =>
    readAmount(text, { ...on(locale), currency: "KWD" }).state;
  expect(state(" ", "en-GB")).toBe("empty");
  expect(["KWD", "12.", "1,"].map((text) => state(text, "en-GB"))).toEqual(
    Array.from({ length: 3 }, () => "partial"),
  );
  // A French page has neither sign between thousands, and a keyboard with digits writes a point.
  expect(readAmount("1.250", { ...on("fr"), currency: "KWD" })).toEqual({
    state: "ambiguous",
    meanings: ["1.250", "1250"],
  });
});

it("takes only digits and a point from a program", () => {
  const read = (text: string) => unitsOf(text, "GBP", { source: "canonical" });
  expect(["25.00", "0.5", "0"].map(read)).toEqual([2500, 50, 0]);
  expect(["1,250", "12,50", "£25", "1e3", "-5"].map(read)).toEqual(
    Array.from({ length: 5 }, () => "invalid"),
  );
});

it("keeps what a number control sends in German, and reads other texts as a German wrote them", () => {
  const read = (text: string) => {
    const number = readDecimal(text, { source: "control", locale: "de-DE", decimals: 3 });
    return number.state === "valid" ? number.value : number.state;
  };
  expect(["1.250", "-0.5", ".5", "1,25", "1.250,5"].map(read)).toEqual([
    1.25, -0.5, 0.5, 1.25, 1250.5,
  ]);
});

it("refuses a number that JavaScript would change, instead of saving another one", () => {
  const read = (text: string, decimals: number) =>
    readDecimal(text, { source: "canonical", decimals });
  expect(read("9007199254740993", 0)).toMatchObject({ state: "invalid", why: "range" });
  expect(read("0.10000000000000000001", 20)).toMatchObject({ state: "invalid", why: "range" });
  expect(read("-20.164722", 6)).toMatchObject({ value: -20.164722 });
});

it.each([
  ["KWD", "1,250"],
  ["KWD", "1.250"],
  ["GBP", "1,250"],
  ["EUR", "1.250"],
  ["JPY", "1,250"],
])("leaves %s %s in a file open until somebody says its format", (currency, text) => {
  expect(unitsOf(text, currency, inFile())).toBe("ambiguous");
});

it("reads a clear cell of a file without its format, and only that format with it", () => {
  const cells = ["12.50", "12,50", "1 234,50", "1,250.50", "1.250,50", "0,125"];
  expect(cells.map((cell) => unitsOf(cell, "KWD", inFile()))).toEqual([
    12_500, 12_500, 1_234_500, 1_250_500, 1_250_500, 125,
  ]);
  expect(cells.map((cell) => unitsOf(cell, "KWD", inFile("en")))).toEqual([
    12_500,
    "invalid",
    "invalid",
    1_250_500,
    "invalid",
    "invalid",
  ]);
  expect(unitsOf("1.250", "KWD", inFile("de"))).toBe(1_250_000);
});

it("reads prices and weights of one Swiss file in one format", () => {
  const numbers = spreadsheetNumbers("fr-CH");
  expect(numbers.amount("12,50", "CHF", { line: 2, column: "Price" }).state).toBe("valid");
  expect(numbers.decimal("0,5", 1, { line: 2, column: "Weight" }).state).toBe("valid");
});

it("refuses a second format in one file", () => {
  const numbers = spreadsheetNumbers(undefined);
  const read = (cell: string, line: number) =>
    numbers.amount(cell, "GBP", { line, column: "Price" }).state;
  expect([read("3", 2), read("1,250.50", 3), read("12,50", 4)]).toEqual([
    "valid",
    "valid",
    "invalid",
  ]);
  expect(numbers.samples()).toEqual([
    { line: 3, column: "Price", written: "1,250.50", read: "1250.50 GBP" },
  ]);
});

const everywhere = [
  "en-GB",
  "en-IN",
  "en-ZA",
  "fr",
  "fr-CH",
  "de-AT",
  "de-CH",
  "pt-PT",
  "ar-EG",
  "hi",
];
it.each([
  ["GBP", [0, 1, 125_050, Number.MAX_SAFE_INTEGER]],
  ["JPY", [0, 4999, Number.MAX_SAFE_INTEGER]],
  ["KWD", [0, 1, 1250, 1_250_000, Number.MAX_SAFE_INTEGER]],
  ["CLF", [1, 12_500]],
  ["INR", [499_900, 12_345_678]],
  ["XOF", [4999]],
])(
  "reads back every %s amount that it writes, for people and for programs",
  (currency, amounts) => {
    for (const units of amounts) {
      for (const locale of everywhere)
        for (const write of [moneyText, editableAmount])
          expect(unitsOf(write(units, currency, locale), currency, on(locale))).toBe(units);
      const decimals = { JPY: 0, XOF: 0, KWD: 3, CLF: 4 }[currency] ?? 2;
      expect(unitsOf(decimalText(units, decimals), currency, { source: "canonical" })).toBe(units);
    }
  },
);

it("writes the last penny of the largest amount", () => {
  expect(moneyText(9_007_199_254_740_991, "GBP", "en-GB")).toBe("£90,071,992,547,409.91");
  expect(decimalText(9_007_199_254_740_991, 2)).toBe("90071992547409.91");
  expect(moneyText(499_900, "INR", "en-IN")).toBe("₹4,999");
  expect(moneyText(1500, "IQD", "en")).toMatch(/1\.500$/u);
  expect(editableNumber(-1250.5, "de")).toBe("-1250,5");
});

it.each([
  [145, 0.7, "half-up", 0, 102],
  [50_000_001, 0.999_999_99, "half-up", 0, 50_000_000],
  [1_000_000_000_000_001, 1, "half-up", 0, 1_000_000_000_000_001],
  [2340, 1.17, "up", 0, 2738],
  [2000, 1.17, "up", 0, 2340],
  [1, 20.125, "half-up", 4, 201_250],
  [1, 1e-7, "up", 2, 1],
  // Each digit that somebody wrote counts, however small the part is.
  [1, 1_000_000_000.000_001, "up", 0, 1_000_000_001],
  [100, 1.000_000_000_000_000_2, "up", 0, 101],
  [10, 0.999_999_999_999_999_9, "down", 0, 9],
  [Number.MAX_SAFE_INTEGER, 0.5, "down", 0, 4_503_599_627_370_495],
  [999, 0.1, "down", 0, 99],
] as const)(
  "multiplies %d by %d and rounds %s with %i more places",
  (units, factor, how, shift, result) => {
    expect(timesFactor(units, factor, how, shift)).toBe(result);
  },
);

it("rounds half up although a computed factor is a little less than what it stands for", () => {
  // A sixth of 1047 is 174.5, and so are these a twelfth of 10050 and 45 hundredths of 1030.
  expect(timesComputedFactor(1047, 20 / 120)).toBe(175);
  expect(timesComputedFactor(10_050, 1 / 12)).toBe(838);
  expect(timesComputedFactor(1030, 1 - 0.55)).toBe(464);
  expect(timesComputedFactor(50_000_001, 0.999_999_99)).toBe(50_000_000);
  expect(timesComputedFactor(1_000_000_000_000_001, 1)).toBe(1_000_000_000_000_001);
});

it("gives no result that is too large to be counted, and still counts through a large product", () => {
  const most = Number.MAX_SAFE_INTEGER;
  expect(timesFactor(most, 1, "up")).toBe(most);
  expect(timesFactor(most, 1.000_000_1, "half-up")).toBeUndefined();
  expect(timesFactor(1, 90_071_992_547_409.92, "up", 2)).toBeUndefined();
  expect(timesFactor(1, Number.NaN, "up")).toBeUndefined();
  expect(timesFactor(1, Number.POSITIVE_INFINITY, "up")).toBeUndefined();
  expect(proportion(most, most - 1, most, "down")).toBe(most - 1);
  expect(() => proportion(most, 3, 2, "down")).toThrow(RangeError);
});

it("shares 100 pence as it always has, without losing one", () => {
  expect(shares(100, [1, 1, 1])).toEqual([33, 34, 33]);
  expect(shares(1, [1, 1, 1])).toEqual([0, 1, 0]);
});

it("counts a decimal in units only if that is exact", () => {
  expect(unitsIn(12.5, 2)).toBe(1250);
  expect(unitsIn(12.505, 2)).toBeUndefined();
  expect(unitsIn("90071992547409.91", 2)).toBe(9_007_199_254_740_991);
  expect(unitsIn(1e-7, 7)).toBe(1);
  expect(sameNumberIn("JPY", 2500, "GBP")).toBe(25);
  expect(sameNumberIn("JPY", 2599, "GBP")).toBeNull();
  expect(sameNumberIn("KWD", 2500, "GBP")).toBe(25_000);
});
