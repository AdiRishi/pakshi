import { expect, it } from "vitest";

import { opensOf } from "../../src/rules/opens.ts";
import { answersAgain, nothingToPay, purchaseName, type Sale } from "../../src/rules/purchase.ts";

const sale = (change: Partial<Sale>): Sale => ({
  title: "Ring sling class",
  amount: { minorUnits: 2500, currency: "GBP" },
  lines: [],
  goods: null,
  taxCode: null,
  times: null,
  bill: null,
  creates: [],
  opens: null,
  until: null,
  every: null,
  first: null,
  for: null,
  once: null,
  ...change,
});
const course = opensOf({ courses: "ragas" });
const booking = [{ collection: "bookings", id: "1", values: { classId: "monday" } }];
const free = { minorUnits: 0, currency: "GBP" };

it("has nothing to charge for something free, or for access that they have for good", () => {
  expect(nothingToPay(sale({ creates: booking, amount: free }), {})).toBe("free");
  expect(nothingToPay(sale({ opens: course }), course)).toBe("owned");
  expect(nothingToPay(sale({ opens: course }), opensOf({ courses: "all" }))).toBe("owned");
  expect(nothingToPay(sale({ opens: course }), opensOf({ courses: "other" }))).toBeNull();
  // They still get a place, or it is a gift.
  expect(nothingToPay(sale({ opens: course, creates: booking }), course)).toBeNull();
  expect(nothingToPay(sale({}), course)).toBeNull();
});

it("finds the same purchase again, at a new price and with a new title", () => {
  const ann = { account: "ann" };
  const name = (change: Partial<Sale>, who = ann) => purchaseName(sale(change), who, null);
  const again = [{ ...booking[0]!, id: "2" }];
  expect(name({ creates: again, title: "New", amount: free })).toBe(name({ creates: booking }));
  expect(name({ creates: booking }, { account: "ben" })).not.toBe(name({ creates: booking }));
  expect(name({ opens: course, every: "month" })).not.toBe(name({ opens: course }));
  // A gift is only the same gift if it says the same.
  expect(name({ amount: free })).not.toBe(name({}));
  const bill = { for: { collection: "stays", id: "1" }, once: "rest" };
  expect(name(bill, { account: "ben" })).toBe(name({ ...bill, title: "Rest" }));
  expect(name({ ...bill, once: "repair" })).not.toBe(name(bill));
  expect(purchaseName(sale({}), null, null)).toBeNull();
});

it("answers a new start with the payment that is on its way, and with a bill that is paid", () => {
  const paid = { state: "paid", amount: 2500, credit: 0, refunded: 0 } as const;
  const coming = { ...paid, state: "processing" } as const;
  const bill = sale({ for: { collection: "stays", id: "1" }, once: "rest" });
  expect(answersAgain(paid, bill)).toBe(true);
  expect(answersAgain({ ...paid, refunded: 500 }, bill)).toBe(true);
  expect(answersAgain({ ...paid, refunded: 2500 }, bill)).toBe(false);
  expect(answersAgain({ ...paid, amount: 0 }, bill)).toBe(true);
  // The same class can be booked twice, but not while the first payment is on its way.
  expect(answersAgain(paid, sale({ creates: booking }))).toBe(false);
  expect(answersAgain(coming, sale({ creates: booking }))).toBe(true);
  expect(answersAgain({ ...paid, state: "open" }, sale({ creates: booking }))).toBe(false);
  expect(answersAgain(coming, sale({}))).toBe(false);
  // An order is sold once, also when its money went back.
  const order = sale({ goods: "order-1" });
  expect(answersAgain({ ...paid, refunded: 2500 }, order)).toBe(true);
  expect(answersAgain({ ...paid, state: "open" }, order)).toBe(false);
});
