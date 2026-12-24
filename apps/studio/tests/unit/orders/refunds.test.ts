import type { RefundHistory } from "@pakshi/staff";
import { expect, it } from "vitest";

import { saleTotals, suggestedRefund } from "../../../src/orders/refunds.ts";

const balance: RefundHistory = {
  applying: false,
  disputed: false,
  overturned: false,
  attempts: [],
  failed: false,
  unconfirmed: false,
  full: false,
  nextKey: "first",
  pending: 0,
  refunded: 0,
};
const attempt = { kind: "refund", amount: 200, createdAt: 100, settled: null } as const;
const paidBack = { ...attempt, refundId: "re_1", status: "succeeded", applied: true } as const;

it("offers for a refund only what the card paid and no other refund has taken", () => {
  const waiting = { ...attempt, refundId: null, status: "pending", applied: false } as const;
  const history = {
    ...balance,
    refunded: 200,
    pending: 200,
    nextKey: null,
    attempts: [paidBack, waiting],
  } satisfies RefundHistory;
  expect(
    saleTotals({ amount: 1000, giftCard: 300, giftReturned: 0, balance: history }),
  ).toMatchObject({ total: 1300, refunded: 200, retained: 1100, refundable: 600 });
});

it("suggests what the returned goods cost, but never a refund that reverses the whole sale", () => {
  const line = { discount: 0, discountLabel: null, promotion: 0, rateBps: 0, tax: 0 };
  const terms = {
    reference: "quote",
    lines: [
      {
        ...line,
        kind: "physical",
        variantId: "map",
        title: "Map",
        quantity: 2,
        unitPrice: 550,
        total: 1100,
      },
      {
        ...line,
        kind: "access",
        variantId: "audio",
        title: "Audio",
        quantity: 1,
        unitPrice: 1100,
        total: 1100,
      },
    ],
    delivery: { kind: "collection", label: "Clock tower" },
    subtotal: 2200,
    discount: 0,
    shipping: 320,
    shippingTax: 0,
    tax: 0,
    taxMode: "inclusive",
    giftCard: 0,
    stockedBy: "commerce",
  } as const;
  const order = {
    amount: 2520,
    refunded: 0,
    giftReturned: 0,
    balance,
    returned: [{ variantId: "map", quantity: 1 }],
    returnedValue: 550,
    terms,
  } satisfies Parameters<typeof suggestedRefund>[0];
  expect(suggestedRefund(order)).toBe(550);
  expect(suggestedRefund({ ...order, balance: { ...balance, refunded: 250 } })).toBe(300);
  // Refunding all that the card paid would also take back the recording the customer kept.
  const mostlyGift = { ...order, amount: 520, terms: { ...terms, giftCard: 2000 } };
  expect(suggestedRefund(mostlyGift)).toBeUndefined();
});
