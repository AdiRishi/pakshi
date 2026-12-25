import { expect, it } from "vitest";

import { opensOf } from "../../src/rules/opens.ts";
import { nothingToPay, purchaseName, type Sale } from "../../src/rules/purchase.ts";

const sale = (change: Partial<Sale>): Sale => ({
  title: "Ring sling class",
  amount: { minor: 2500, currency: "GBP" },
  creates: [],
  opens: null,
  until: null,
  every: null,
  for: null,
  once: null,
  ...change,
});
const course = opensOf({ courses: "ragas" });
const booking = [{ collection: "bookings", id: "1", values: { classId: "monday" } }];
const free = { minor: 0, currency: "GBP" };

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
