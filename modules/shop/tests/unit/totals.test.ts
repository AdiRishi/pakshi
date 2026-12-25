import { expect, it } from "vitest";

import { problemOf, type Code } from "../../src/rules/codes.ts";
import { paidFor, taxIn, totalsOf } from "../../src/rules/totals.ts";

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
  expect(taxIn(12_000, 20)).toBe(2000);
  expect(taxIn(4534, 20)).toBe(756);
  // Switzerland's rate has a decimal: 8.1% in CHF 100.00 is CHF 7.49.
  expect(taxIn(10_000, 8.1)).toBe(749);
  expect(taxIn(999, 0)).toBe(0);
});

it("gives back exactly what a line cost, however its things come back", () => {
  const line = { total: 1000, quantity: 3 };
  expect([paidFor(line, 0, 1), paidFor(line, 1, 1), paidFor(line, 2, 1)]).toEqual([333, 334, 333]);
  expect(paidFor(line, 0, 3)).toBe(1000);
  expect(paidFor(line, 1, 2)).toBe(667);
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
