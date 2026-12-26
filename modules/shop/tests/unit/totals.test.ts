import { expect, it } from "vitest";

import { drop, type Pool } from "../../src/rules/books.ts";
import { problemOf, type Code } from "../../src/rules/codes.ts";
import { partsOf, taxIn } from "../../src/rules/tax.ts";
import { totalsOf } from "../../src/rules/totals.ts";

const thing = (price: number, quantity = 1) => ({ price, quantity });

it("takes a code off the things, shares it between them, and adds the delivery", () => {
  // 2 × £18.00 and £9.99, less 10%, and £3.95 for the post.
  const order = totalsOf(
    [thing(1800, 2), thing(999)],
    { percent: 10 },
    { price: 395, freeFrom: null },
  );
  expect(order).toEqual({
    subtotal: 4599,
    discount: 460,
    lines: [3240, 899],
    delivery: 395,
    total: 4534,
  });
});

it("shares what doesn't come out even without losing a penny", () => {
  expect(totalsOf([thing(100), thing(100), thing(100)], { amount: 100 }, null)).toMatchObject({
    lines: [67, 66, 67],
    total: 200,
  });
  // Nothing costs less than nothing, however much a code is worth.
  expect(totalsOf([thing(5), thing(1)], { amount: 500 }, { price: 300, freeFrom: null })).toEqual({
    subtotal: 6,
    discount: 6,
    lines: [0, 0],
    delivery: 300,
    total: 300,
  });
  // Yen have no decimals: 15% of 333 is 49.95.
  expect(totalsOf([thing(333)], { percent: 15 }, null).total).toBe(283);
});

it("delivers for nothing once the things cost enough after the code", () => {
  const post = { price: 395, freeFrom: 5000 };
  expect(totalsOf([thing(5000)], null, post).delivery).toBe(0);
  expect(totalsOf([thing(4999)], null, post).delivery).toBe(395);
  expect(totalsOf([thing(5000)], { amount: 1 }, post).delivery).toBe(395);
});

it("finds the tax that a price includes", () => {
  const taxOf = (amount: number, percent: number) =>
    taxIn(amount, partsOf({ name: "VAT", percent })).map((tax) => tax.amount);
  expect(taxOf(12_000, 20)).toEqual([2000]);
  expect(taxOf(4534, 20)).toEqual([756]);
  // Switzerland's rate has a decimal: 8.1% in CHF 100.00 is CHF 7.49.
  expect(taxOf(10_000, 8.1)).toEqual([749]);
  expect(taxIn(999, partsOf(null))).toEqual([]);
});

it("takes pieces out of a line without losing a penny of its price or its tax", () => {
  const tax = { name: "VAT", ppm: 200_000, of: 200_000, base: 1000, amount: 167 };
  let left: Pool = { units: 3, value: 1000, taxes: [tax] };
  const gone = [1, 1, 1].map((units) => {
    const dropped = drop(left, units);
    ({ left } = dropped);
    return [dropped.gone.value, dropped.gone.taxes[0]?.amount];
  });
  expect(gone).toEqual([
    [333, 56],
    [334, 56],
    [333, 55],
  ]);
  expect(left).toMatchObject({ units: 0, value: 0, taxes: [{ base: 0, amount: 0 }] });
});

it("says why a code takes nothing off", () => {
  const code: Code = {
    takes: { percent: 10 },
    least: 2000,
    from: 100,
    until: 200,
    most: 2,
    used: 1,
  };
  expect(problemOf(code, 2000, 100)).toBeNull();
  expect(problemOf(null, 2000, 100)).toEqual({ is: "unknown" });
  expect(problemOf(code, 2000, 99)).toEqual({ is: "not_yet", from: 100 });
  expect(problemOf(code, 2000, 200)).toEqual({ is: "over" });
  expect(problemOf(code, 1999, 150)).toEqual({ is: "too_little", least: 2000 });
  expect(problemOf({ ...code, used: 2 }, 2000, 150)).toEqual({ is: "used_up" });
});
