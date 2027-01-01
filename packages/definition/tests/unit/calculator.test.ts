import { describe, expect, it } from "vitest";

import { plainNumber } from "../../src/numbers.ts";
import * as server from "../../src/numbers/server.ts";
import { math, timesComputed } from "../../src/numbers/site.ts";

const most = Number.MAX_SAFE_INTEGER;

/*
 * One list of answers, worked out by hand, for the Runtime and for sites. Neither library is the
 * measure of the other one.
 */
describe.each([
  ["server", server],
  ["site", math],
] as const)("on the library of the %s", (_, calculator) => {
  const { exact, moneyOf, partOf, ppmOf, proportion, readMoney, shares, sumOf, sumOfMoney } =
    // SAFETY: Both are the same functions. Only the decimals inside differ, and no test looks at them.
    calculator as typeof server;

  it.each([
    [145, "0.7", "half-up", 102],
    [50_000_001, "0.99999999", "half-up", 50_000_000],
    [2340, "1.17", "up", 2738],
    [2000, "1.17", "up", 2340],
    [1, "1000000000.000001", "up", 1_000_000_001],
    [1, "0.5", "half-up", 1],
    [1, "0.4999999999999999", "half-up", 0],
    [1, "0.49999999999999999999999999999999999999", "half-up", 0],
    [100, "1.0000000000000000000002", "up", 101],
    [10, "0.9999999999999999", "down", 9],
    [most, "0.5", "down", 4_503_599_627_370_495],
    [-5, "0.5", "half-up", -2],
    [-7, "0.5", "half-up", -3],
    [-5, "0.5", "up", -2],
    [-5, "0.5", "down", -3],
    [-10, "0.51", "half-up", -5],
    [-10, "0.5", "down", -5],
  ] as const)("multiplies %d by %s and rounds %s", (units, factor, rounding, result) => {
    expect(exact(units).times(factor).rounded(rounding).units).toBe(result);
  });

  it.each([
    [6, 1, 12, "half-up", 1],
    [10_050, 1, 12, "half-up", 838],
    [1047, 20, 120, "half-up", 175],
    [1, 1, 3, "up", 1],
    [2, 1, 3, "down", 0],
    [-1, 1, 2, "half-up", 0],
    [-3, 1, 2, "half-up", -1],
    [-1, 1, 3, "down", -1],
    [-1, 1, 3, "up", 0],
    [most, most - 1, most, "down", most - 1],
    [most, 1, 2, "half-up", 4_503_599_627_370_496],
  ] as const)("takes a part of %d, %d of %d, and rounds %s", (whole, some, all, rounding, part) => {
    expect(proportion(whole, some, all, rounding)).toBe(part);
  });

  it("shares an amount without losing or making a unit", () => {
    expect(shares(100, [1, 1, 1])).toEqual([33, 34, 33]);
    expect(shares(1, [1, 1, 1])).toEqual([0, 1, 0]);
    // Each weight counts exactly, and their sum is past what a number does.
    expect(shares(1, [most - 1, most])).toEqual([0, 1]);
    expect(shares(most, [most, most, most])).toEqual([
      3_002_399_751_580_330, 3_002_399_751_580_331, 3_002_399_751_580_330,
    ]);
    expect(shares(5, [0, 3, 0])).toEqual([0, 5, 0]);
    expect(partOf(999, 3, 3)).toBe(999);
  });

  it("adds through sums that are too large, and refuses a result that is", () => {
    expect(sumOf([2, most, -(most - 1)])).toBe(3);
    expect(sumOf([])).toBe(0);
    expect(() => sumOf([most, 1])).toThrow(RangeError);
    expect(exact(most).times(3).minus(most, most).units).toBe(most);
    // It fits until the rounding.
    expect(exact(most).plus("0.5").rounded("half-up").fitting).toBeUndefined();
    expect(() => proportion(most, 3, 2, "down")).toThrow(RangeError);
  });

  it("takes no fraction without a rounding, and no number that isn't whole", () => {
    expect(() => exact("0.5").units).toThrow(RangeError);
    for (const wrong of [0.5, Number.NaN, Number.POSITIVE_INFINITY, most + 1])
      expect(() => exact(wrong)).toThrow(RangeError);
    for (const wrong of ["", "1e5", "0,5", "0x10", ".5", "1.", " 1", `0.${"1".repeat(500)}`])
      expect(() => exact(wrong)).toThrow(RangeError);
    expect(() => exact(1).ratio(1, 0, "half-up")).toThrow(RangeError);
  });

  it("counts through any number of JavaScript, and refuses only its result", () => {
    const [largest, smallest] = [Number.MAX_VALUE, Number.MIN_VALUE].map(plainNumber);
    expect(exact(largest!).times(most).fitting).toBeUndefined();
    expect(moneyOf(most, "JPY").convert("KWD", largest!, "up").fitting).toBeUndefined();
    expect(moneyOf(most, "KWD").convert("JPY", smallest!, "up").units).toBe(1);
  });

  it("reads the amounts of a program in the decimals of their currency", () => {
    const unitsOf = (text: string, currency: string) =>
      readMoney(text, currency)?.rounded("half-up").units;
    expect(unitsOf("12.345", "KWD")).toBe(12_345);
    expect(unitsOf("12.345", "GBP")).toBe(1235);
    expect(unitsOf("12.5", "JPY")).toBe(13);
    expect(unitsOf("0.00005", "CLF")).toBe(1);
    expect(unitsOf("90071992547409.91", "GBP")).toBe(most);
    for (const text of ["", "free", "1,250.00", "1e3"])
      expect(readMoney(text, "GBP")).toBeUndefined();
  });

  it("converts an amount with one rounding, whatever the sizes of the units are", () => {
    const pounds = moneyOf(2500, "GBP");
    expect(pounds.convert("JPY", "191.37", "up").units).toBe(4785);
    expect(pounds.convert("KWD", "0.4127", "half-up").units).toBe(10_318);
    expect(moneyOf(4785, "JPY").convert("GBP", "0.0052", "down").units).toBe(2488);
    expect(moneyOf(1, "CLF").convert("USD", "40", "half-up").units).toBe(0);
  });

  it("never adds up two currencies", () => {
    const [pounds, yen] = [moneyOf(2500, "GBP"), moneyOf(2500, "JPY")];
    expect(sumOfMoney("GBP", [pounds, pounds]).units).toBe(5000);
    expect(pounds.minus(moneyOf(3000, "GBP")).units).toBe(-500);
    // @ts-expect-error Both currencies are known.
    expect(() => pounds.plus(yen)).toThrow(TypeError);
    const [one, other]: readonly string[] = ["GBP", "JPY"];
    expect(() => moneyOf(1, one!).plus(moneyOf(1, other!))).toThrow(TypeError);
    expect(() => moneyOf(1, one!).compare(moneyOf(1, other!))).toThrow(TypeError);
  });

  it("keeps a percent in millionths", () => {
    expect(ppmOf(20.125)).toBe(201_250);
    expect(ppmOf(9.975)).toBe(99_750);
    expect(ppmOf(1e-7)).toBe(0);
  });
});

it("rounds half up although a computed factor is a little less than what it stands for", () => {
  // A sixth of 1047 is 174.5, and so are these a twelfth of 10050 and 45 hundredths of 1030.
  expect(timesComputed(1047, 20 / 120)).toBe(175);
  expect(timesComputed(10_050, 1 / 12)).toBe(838);
  expect(timesComputed(6, 1 / 12)).toBe(1);
  expect(timesComputed(1030, 1 - 0.55)).toBe(464);
  expect(timesComputed(145, 0.7)).toBe(102);
  expect(timesComputed(50_000_001, 0.999_999_99)).toBe(50_000_000);
  expect(timesComputed(1_000_000_000_000_001, 1)).toBe(1_000_000_000_000_001);
  expect(timesComputed(most, 1.000_000_1)).toBeUndefined();
  expect(timesComputed(1, Number.NaN)).toBeUndefined();
  expect(timesComputed(1, Number.MAX_VALUE)).toBeUndefined();
  expect(timesComputed(most, Number.MIN_VALUE)).toBe(0);
});
