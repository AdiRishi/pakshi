import type { OrderPayment } from "@repo/payments/contract";
import { expect, it } from "vitest";

import { cashToCollect } from "../../src/orders/cash.ts";
import { funding } from "../../src/orders/funding.ts";
import { cashSettlement, onlineSettlement } from "../../src/rules/settlement.ts";

const most = Number.MAX_SAFE_INTEGER;

const receipt = (fields: Partial<OrderPayment>): OrderPayment => ({
  id: "payment",
  title: "Order 1",
  amount: 0,
  currency: "GBP",
  state: "paid",
  url: null,
  until: null,
  way: null,
  paidAt: 1,
  isTest: false,
  declined: false,
  once: null,
  attempt: null,
  refunded: 0,
  goingBack: 0,
  takenOutside: 0,
  disputed: 0,
  isCancelled: false,
  isMistaken: false,
  ...fields,
});

type Line = Parameters<typeof cashSettlement>[1][number];
type Order = Parameters<typeof funding>[0];
// SAFETY: These functions read only the two values of a line.
const line = (fields: Partial<Line>) => ({ unbilled_value: 0, sent_value: 0, ...fields }) as Line;
// SAFETY: These functions read only these columns of an order.
const order = (fields: Partial<Order>) =>
  ({
    status: "placed",
    currency: "GBP",
    pay_by: "online",
    fulfilment_state: "unsent",
    paid_at: null,
    cash_unit: 1,
    ...fields,
  }) as Order;

// The sum of all receipts is past what a number counts, and what is left of them isn't.
const receipts = [receipt({ amount: 2 }), receipt({ amount: most, refunded: most - 1 })];

it("counts every penny of a receipt that went back almost whole", () => {
  const settled = cashSettlement(receipts, [line({ sent_value: 3 })], 1, 0, () => false);
  expect(settled.net).toBe(3);
  expect(settled.covered).toBe(receipts[1]);
});

it("refuses to settle an order with a receipt in another currency", () => {
  const mixed = [receipt({ amount: 300 }), receipt({ amount: 300, currency: "JPY" })];
  expect(() => cashSettlement(mixed, [], 1, 0, () => false)).toThrow(TypeError);
  expect(() => onlineSettlement(mixed, 600)).toThrow(TypeError);
  expect(() => funding(order({}), 600, mixed)).toThrow(TypeError);
  expect(() => funding(order({ currency: "JPY" }), 300, mixed.slice(0, 1))).toThrow(TypeError);
});

it("says what an order with two receipts still needs", () => {
  const part = [
    receipt({ amount: 1000, refunded: 300, goingBack: 100 }),
    receipt({ amount: 500, disputed: 500, refunded: 500 }),
  ];
  expect(funding(order({}), 2000, part)).toMatchObject({
    paid: 1500,
    refunded: 800,
    // A hundred is still on its way, and the bank took five hundred in the dispute.
    returned: 200,
    retained: 800,
    due: 500,
  });
});

it("asks for whole coins at the door, and leaves the rest for the next parcel", () => {
  const cash = order({ pay_by: "cash", currency: "MUR", cash_unit: 100 });
  expect(cashToCollect(cash, [line({ unbilled_value: 1250 })], [])).toBe(1200);
});
