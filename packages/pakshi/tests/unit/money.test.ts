import { money } from "pakshi";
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

it("reads amounts of code in one way, whatever the language of the site", () => {
  expect(money("1.250", "KWD").minorUnits).toBe(1250);
  expect(money(12.5, "GBP").minorUnits).toBe(1250);
  for (const wrong of ["1,250", "£12", "1e3", "", "-5", "12.505"])
    expect(() => money(wrong, "GBP")).toThrow(RangeError);
});
