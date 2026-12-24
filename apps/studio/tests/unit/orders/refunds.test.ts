import type { RefundHistory } from "@pakshi/staff";
import { expect, it } from "vitest";

import {
  missingModules,
  refundWarnings,
  saleTotals,
  stockProblem,
  suggestedRefund,
  waitingHelp,
} from "../../../src/orders/refunds.ts";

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

it("names the module a sale waits for, until there is nothing left to do", () => {
  const sale = { delivery: "failed", balance, needs: ["access", "orders"] } as const;
  expect(missingModules(sale, ["orders", "payments"])).toEqual(["Access"]);
  expect(missingModules(sale, ["access", "orders"])).toEqual([]);
  expect(missingModules({ ...sale, delivery: "done" }, ["orders"])).toEqual([]);
  const refunding = { ...balance, applying: true };
  expect(missingModules({ ...sale, delivery: "done", balance: refunding }, ["orders"])).toEqual([
    "Access",
  ]);
});

it("says that a refund is waiting, not the purchase, once the money is back", () => {
  const paid = { delivery: "pending", balance } as const;
  expect(waitingHelp(paid)).toBe("payments.delivery.waitingHelp");
  expect(waitingHelp({ ...paid, delivery: "failed" })).toBe("payments.delivery.failedHelp");
  const refunded = { ...balance, full: true, applying: true, nextKey: null };
  expect(waitingHelp({ delivery: "done", balance: refunded })).toBe("payments.delivery.refundHelp");
});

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
        settled: null,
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
        settled: null,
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
  const half = {
    kind: "refund",
    amount: 400,
    createdAt: 100,
    applied: true,
    settled: null,
  } as const;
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
  const applying = {
    ...confirmed,
    applying: true,
    attempts: [{ ...reversal, applied: false, settled: null }],
  };
  expect(saleTotals({ ...sale, balance: applying })).toMatchObject({
    giftPending: true,
    giftReturned: 0,
  });
  const applied = { ...confirmed, attempts: [{ ...reversal, applied: true, settled: null }] };
  expect(saleTotals({ ...sale, giftReturned: 1300, balance: applied })).toMatchObject({
    total: 1300,
    refunded: 0,
    retained: 0,
    giftPending: false,
    giftReturned: 1300,
  });
});

const priced = { discount: 0, discountLabel: null, promotion: 0, rateBps: 0, tax: 0 };
const maps = {
  ...priced,
  kind: "physical",
  variantId: "map",
  title: "Map",
  quantity: 2,
  unitPrice: 550,
  total: 1100,
} as const;
const recording = {
  ...priced,
  kind: "access",
  variantId: "audio",
  title: "Audio",
  quantity: 1,
  unitPrice: 1100,
  total: 1100,
} as const;

/** Two £5.50 maps, an £11 recording and £3.20 postage. */
const order = {
  amount: 2520,
  refunded: 0,
  giftReturned: 0,
  balance,
  returned: [{ variantId: "map", quantity: 1 }],
  returnedValue: 550,
  terms: {
    reference: "quote",
    lines: [maps, recording],
    delivery: { kind: "collection", label: "Clock tower" },
    subtotal: 2200,
    discount: 0,
    shipping: 320,
    shippingTax: 0,
    tax: 0,
    taxMode: "inclusive",
    giftCard: 0,
    stockedBy: "commerce",
  },
} satisfies Parameters<typeof suggestedRefund>[0];

it("offers another try at a return to stock only while the shop can take the goods", () => {
  const { terms } = order;
  expect(stockProblem({ stockReturn: "failed", terms }, ["orders", "commerce"])).toBe("failed");
  expect(stockProblem({ stockReturn: "pending", terms }, ["orders", "commerce"])).toBe("pending");
  expect(stockProblem({ stockReturn: "failed", terms }, ["orders"])).toBe("waiting");
  expect(stockProblem({ stockReturn: null, terms }, ["orders"])).toBeNull();
});

it("suggests what the returned goods cost, less what staff already refunded", () => {
  expect(suggestedRefund(order)).toBe(550);
  expect(suggestedRefund({ ...order, balance: { ...balance, refunded: 250 } })).toBe(300);
  expect(suggestedRefund({ ...order, returned: [], returnedValue: 0 })).toBe(2520);
});

it("suggests nothing when it would reverse goods the customer kept", () => {
  const giftCard = { ...order, amount: 520, terms: { ...order.terms, giftCard: 2000 } };
  expect(suggestedRefund(giftCard)).toBeUndefined();
  expect(suggestedRefund({ ...order, balance: { ...balance, refunded: 550 } })).toBeUndefined();
});

it("suggests the rest of the charge once everything in the order came back", () => {
  const terms = { ...order.terms, giftCard: 900, lines: [maps] };
  const returned = [{ variantId: "map", quantity: 2 }];
  expect(suggestedRefund({ ...order, amount: 520, terms, returned, returnedValue: 1100 })).toBe(
    520,
  );
});

it("keeps warning about a refund the provider never confirmed, whatever happened since", () => {
  const failed = { kind: "refund", amount: 400, createdAt: 100, status: "failed" } as const;
  const unconfirmed = { ...failed, refundId: null, applied: false, settled: null };
  const declined = { ...failed, refundId: "re_1", applied: false, settled: null };
  const sentBack = { ...failed, refundId: "re_2", applied: true, settled: null };
  const paid = {
    ...failed,
    refundId: "re_3",
    status: "succeeded",
    applied: true,
    settled: null,
  } as const;
  const told = (...attempts: RefundHistory["attempts"][number][]) =>
    refundWarnings({
      ...balance,
      attempts,
      unconfirmed: attempts.includes(unconfirmed),
    });
  expect(told(unconfirmed)).toEqual(["orders.refund.unconfirmed"]);
  expect(told(unconfirmed, paid)).toEqual(["orders.refund.unconfirmed"]);
  expect(told(unconfirmed, sentBack)).toEqual([
    "orders.refund.unconfirmed",
    "orders.refund.sentBack",
  ]);
  expect(told(declined)).toEqual(["orders.refund.problem.failed"]);
  expect(told(declined, paid)).toEqual([]);
});
