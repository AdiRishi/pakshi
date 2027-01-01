import { money, type Money } from "pakshi";
import { expect, it } from "vitest";

it("takes part of an amount exactly and rounds half a penny up", () => {
  const times = (amount: string, factor: number) =>
    money.times(money(amount, "GBP"), factor).minorUnits;
  expect(times("1.45", 0.7)).toBe(102);
  // The VAT in a price with 20% of it.
  expect(times("10.47", 20 / 120)).toBe(175);
  expect(times("500000.01", 0.999_999_99)).toBe(50_000_000);
  expect(times("10000000000000.01", 1)).toBe(1_000_000_000_000_001);
  expect(() => times("90071992547409.91", 2)).toThrow("this large");
  expect(() => times("1", -1)).toThrow("below zero");
  expect(() => times("90071992547409.91", -2)).toThrow("below zero");
  expect(() => times("1", Number.NaN)).toThrow("this large");
});

it("takes a factor in a text exactly as it is written, and a ratio with one rounding", () => {
  const penny = money("0.01", "GBP");
  expect(money.times(penny, "0.4999999999999999").minorUnits).toBe(0);
  expect(money.times(penny, "0.5").minorUnits).toBe(1);
  expect(money.times(money("25", "GBP"), "0.9").text).toBe("£22.50");
  expect(money.ratio(money("0.06", "GBP"), 1, 12).minorUnits).toBe(1);
  expect(money.ratio(money("100.50", "GBP"), 1, 12).minorUnits).toBe(838);
  expect(money.ratio(money("10.47", "GBP"), 20, 120).minorUnits).toBe(175);
  expect(money.ratio(money("1.000", "KWD"), 1, 3).minorUnits).toBe(333);
  expect(money.ratio(money("90071992547409.91", "GBP"), 1, 1).minorUnits).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  for (const wrong of ["", "0,9", "1e3", "90%", "0".repeat(501)])
    expect(() => money.times(penny, wrong)).toThrow("isn't a factor");
  expect(() => money.times(penny, "-0.5")).toThrow("below zero");
  expect(() => money.times(money("90071992547409.91", "GBP"), "1.1")).toThrow("this large");
  for (const [part, whole] of [
    [1, 0],
    [1, -2],
    [0.5, 2],
    [1, Number.NaN],
    [-1, 2],
  ] as const)
    expect(() => money.ratio(penny, part, whole)).toThrow("two whole numbers");
});

it("adds and subtracts only what is in one currency and can be counted", () => {
  const most = money("90071992547409.91", "GBP");
  const [pounds, yen]: readonly Money[] = [money(1, "GBP"), money(1, "JPY")];
  expect(money.add(money("0.1", "GBP"), money("0.2", "GBP"), money(1, "GBP")).minorUnits).toBe(130);
  expect(money.subtract(most, money("90071992547409.90", "GBP")).minorUnits).toBe(1);
  expect(() => money.add(most, money("0.01", "GBP"))).toThrow("this large");
  expect(() => money.subtract(money(1, "GBP"), money(2, "GBP"))).toThrow("below zero");
  expect(() => money.add(pounds!, yen!)).toThrow("GBP and JPY can't be added up.");
});

it("reads amounts of code in one way, whatever the language of the site", () => {
  expect(money("1.250", "KWD").minorUnits).toBe(1250);
  expect(money(12.5, "GBP").minorUnits).toBe(1250);
  for (const wrong of ["1,250", "£12", "1e3", "", "-5", "12.505"])
    expect(() => money(wrong, "GBP")).toThrow(RangeError);
});
