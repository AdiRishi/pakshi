import { expect, it } from "vitest";

import { drop, type Pool } from "../../src/rules/books.ts";
import { problemOf, type Code } from "../../src/rules/codes.ts";
import { priceFor, weigh } from "../../src/rules/delivery-price.ts";
import { partsOf, taxIn } from "../../src/rules/tax.ts";
import { totalsOf } from "../../src/rules/totals.ts";

const thing = (price: number, quantity = 1) => ({ price, quantity });

it("takes a code off the things, and shares it between them", () => {
  // 2 × £18.00 and £9.99, less 10%.
  const order = totalsOf([thing(1800, 2), thing(999)], { percent: 10 });
  expect(order).toEqual({
    subtotal: 4599,
    discount: 460,
    lines: [3240, 899],
    total: 4139,
  });
});

it("shares what doesn't come out even without losing a penny", () => {
  expect(totalsOf([thing(100), thing(100), thing(100)], { amount: 100 })).toMatchObject({
    lines: [67, 66, 67],
    total: 200,
  });
  // Nothing costs less than nothing, however much a code is worth.
  expect(totalsOf([thing(5), thing(1)], { amount: 500 })).toEqual({
    subtotal: 6,
    discount: 6,
    lines: [0, 0],
    total: 0,
  });
  // Yen have no decimals: 15% of 333 is 49.95.
  expect(totalsOf([thing(333)], { percent: 15 }).total).toBe(283);
});

it("delivers for nothing once the things cost enough after the code", () => {
  const post = { by: "order", steps: [{ upTo: null, price: 395 }], freeFrom: 5000 } as const;
  expect(priceFor(post, { grams: 0, worth: 5000 })).toBe(0);
  expect(priceFor(post, { grams: 0, worth: 4999 })).toBe(395);
});

it("prices a delivery by the weight or the value of an order, up to its last step", () => {
  const steps = [
    { upTo: 500, price: 395 },
    { upTo: 2000, price: 695 },
  ];
  const byWeight = { by: "weight", steps, freeFrom: 5000 } as const;
  const weighing = (grams: number, worth = 100) => priceFor(byWeight, { grams, worth });
  expect([weighing(0), weighing(500), weighing(500.5), weighing(2000)]).toEqual([
    395, 395, 695, 695,
  ]);
  // Not even for free, because the courier doesn't take it.
  expect([weighing(2001), weighing(2001, 9000)]).toEqual([null, null]);
  const everything = {
    ...byWeight,
    by: "value",
    steps: [...steps, { upTo: null, price: 0 }],
  } as const;
  expect(priceFor(everything, { grams: 9999, worth: 501 })).toBe(695);
  expect(priceFor(everything, { grams: 9999, worth: 2001 })).toBe(0);
});

it("never weighs a thing without a weight as nothing", () => {
  const things = [
    { grams: 0.1, quantity: 3 },
    { grams: null, quantity: 2 },
  ];
  expect(weigh(things, 400)).toBe(800.3);
  // Somebody said that it weighs nothing, such as a voucher by email.
  expect(weigh([{ grams: 0, quantity: 1 }], 400)).toBe(0);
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
