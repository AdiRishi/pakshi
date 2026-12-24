import type { RefundHistory } from "@pakshi/staff";
import { expect, it } from "vitest";

import { returnedDue, saleTotals } from "../../../src/orders/refunds.ts";

const balance: RefundHistory = {
  applying: false,
  disputed: false,
  overturned: false,
  attempts: [],
  failed: false,
  full: false,
  nextKey: "first",
  pending: 0,
  refunded: 0,
};

it("keeps gift credit separate from the refundable charge after a partial refund", () => {
  const partial = {
    ...balance,
    refunded: 200,
    nextKey: "remaining",
    attempts: [
      {
        kind: "refund",
        amount: 200,
        createdAt: 100,
        refundId: "refund",
        status: "succeeded",
        applied: true,
      },
    ],
  } satisfies RefundHistory;
  expect(
    saleTotals({ amount: 1000, giftCard: 300, giftReturned: 0, balance: partial }),
  ).toMatchObject({
    total: 1300,
    giftReturned: 0,
    retained: 1100,
    refundable: 800,
  });
});

it("excludes an unconfirmed refund from the amount available without counting it as returned", () => {
  const waiting = {
    ...balance,
    nextKey: null,
    pending: 200,
    attempts: [
      {
        kind: "refund",
        amount: 200,
        createdAt: 100,
        refundId: null,
        status: "pending",
        applied: false,
      },
    ],
  } satisfies RefundHistory;
  expect(saleTotals({ amount: 800, giftCard: 0, giftReturned: 0, balance: waiting })).toMatchObject(
    {
      retained: 800,
      refundable: 600,
      refunded: 0,
    },
  );
});

it("counts gift credit as returned only when the store returned it", () => {
  const half = { kind: "refund", amount: 400, createdAt: 100, applied: true } as const;
  const twoHalves = {
    ...balance,
    refunded: 400,
    attempts: [
      { ...half, refundId: "first", status: "failed" },
      { ...half, refundId: "second", status: "succeeded" },
    ],
  } satisfies RefundHistory;
  const sale = { amount: 800, giftCard: 300, giftReturned: 0 };
  expect(saleTotals({ ...sale, balance: twoHalves })).toMatchObject({
    giftReturned: 0,
    retained: 700,
  });

  const sentBack = {
    ...balance,
    failed: true,
    attempts: [{ ...half, amount: 800, refundId: "all", status: "failed" }],
  } satisfies RefundHistory;
  expect(saleTotals({ ...sale, giftReturned: 300, balance: sentBack })).toMatchObject({
    full: false,
    refundable: 800,
    giftReturned: 300,
    retained: 800,
  });
});

it("shows gift credit as returning only after a zero-due reversal and as returned once applied", () => {
  const sale = { amount: 0, giftCard: 1300, giftReturned: 0 };
  expect(saleTotals({ ...sale, balance })).toMatchObject({
    full: false,
    retained: 1300,
    giftPending: false,
    giftReturned: 0,
  });
  const reversal = {
    kind: "refund",
    amount: 0,
    createdAt: 100,
    refundId: null,
    status: "succeeded",
  } as const;
  const confirmed = { ...balance, nextKey: null, full: true };
  const applying = { ...confirmed, applying: true, attempts: [{ ...reversal, applied: false }] };
  expect(saleTotals({ ...sale, balance: applying })).toMatchObject({
    giftPending: true,
    giftReturned: 0,
  });
  const applied = { ...confirmed, attempts: [{ ...reversal, applied: true }] };
  expect(saleTotals({ ...sale, giftReturned: 1300, balance: applied })).toMatchObject({
    total: 1300,
    refunded: 0,
    retained: 0,
    giftPending: false,
    giftReturned: 1300,
  });
});

it("suggests what the returned goods cost, less what staff already refunded", () => {
  const order = { amount: 1000, giftCard: 0, returnedValue: 600 };
  expect(returnedDue({ ...order, balance })).toBe(600);
  expect(returnedDue({ ...order, balance: { ...balance, refunded: 250 } })).toBe(350);
  expect(returnedDue({ ...order, balance: { ...balance, refunded: 700 } })).toBe(0);
  // A gift card paid the rest, so the provider can only return what it charged.
  expect(returnedDue({ ...order, amount: 200, giftCard: 800, balance })).toBe(200);
});
