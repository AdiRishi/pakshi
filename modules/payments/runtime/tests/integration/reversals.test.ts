import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { basket, orderFor, shop } from "../basket.ts";
import { access, buyer, ready } from "../storefront.ts";

const listener = new Set(["harbour-loop", "beach"]);

const paidBasket = Effect.gen(function* () {
  const site = yield* shop();
  const { checkout, merchant, commerce, orders } = site;
  const claim = yield* basket(site);
  const { checkoutId } = yield* ready(checkout.confirm(claim));
  merchant.pay(checkoutId);
  yield* checkout.webhook(merchant.notice(checkoutId));
  yield* checkout.drain();
  return { checkout, merchant, commerce, orders, checkoutId };
});

it.effect("a refund made in the merchant's dashboard withdraws access and cancels the order", () =>
  Effect.gen(function* () {
    const { checkout, merchant, commerce, orders, checkoutId } = yield* paidBasket;
    const partial = { id: "re_1", kind: "refund", amount: 220, status: "succeeded" } as const;
    expect(yield* checkout.webhook(merchant.reverse(checkoutId, partial))).toBe(true);
    yield* checkout.drain();
    expect(yield* access.resources("kim")).toEqual(listener);
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "placed",
      refunded: 220,
    });

    const rest = merchant.reverse(checkoutId, { ...partial, id: "re_2", amount: 2000 });
    expect(yield* checkout.webhook(rest)).toBe(true);
    expect(yield* checkout.webhook(rest)).toBe(true);
    yield* checkout.drain();
    expect(yield* access.resources("kim")).toEqual(new Set());
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "cancelled",
      refunded: 2220,
    });
    const inventory = yield* commerce.staff.overview();
    expect(inventory.stock).toMatchObject([{ onHand: 5 }]);
    expect(inventory.giftCards).toMatchObject([{ balance: 300 }]);
    expect(yield* checkout.balance(checkoutId)).toMatchObject({
      full: true,
      nextKey: null,
      attempts: [{ refundId: "re_1" }, { refundId: "re_2" }],
    });
  }),
);

it.effect("a dispute stops staff refunding twice, and withdraws access only when it is lost", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* paidBasket;
    const dispute = { id: "dp_1", kind: "dispute", amount: 2220, status: "pending" } as const;
    yield* checkout.webhook(merchant.reverse(checkoutId, dispute));
    yield* checkout.drain();
    expect(yield* access.resources("kim")).toEqual(listener);
    expect(yield* checkout.balance(checkoutId)).toMatchObject({
      pending: 2220,
      nextKey: null,
      attempts: [{ kind: "dispute", status: "pending" }],
    });

    yield* TestClock.adjust("1 day");
    yield* checkout.drain();
    yield* checkout.webhook(merchant.reverse(checkoutId, { ...dispute, status: "succeeded" }));
    yield* checkout.drain();
    expect(yield* access.resources("kim")).toEqual(new Set());
    expect(yield* checkout.balance(checkoutId)).toMatchObject({ full: true, refunded: 2220 });
  }),
);

it.effect("a refund the bank sends back can be refunded again without undoing the reversal", () =>
  Effect.gen(function* () {
    const { checkout, merchant, commerce, orders, checkoutId } = yield* paidBasket;
    const refund = { id: "re_1", kind: "refund", amount: 2220, status: "succeeded" } as const;
    yield* checkout.webhook(merchant.reverse(checkoutId, refund));
    yield* checkout.drain();

    const returned = merchant.reverse(checkoutId, { ...refund, status: "failed" });
    expect(yield* checkout.webhook(returned)).toBe(true);
    yield* checkout.drain();
    const balance = yield* checkout.balance(checkoutId);
    expect(balance).toMatchObject({
      refunded: 0,
      full: false,
      failed: true,
      attempts: [{ refundId: "re_1", status: "failed", applied: true }],
    });
    const reversed = Effect.gen(function* () {
      expect(yield* access.resources("kim")).toEqual(new Set());
      expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "cancelled" });
      const inventory = yield* commerce.staff.overview();
      expect(inventory.stock).toMatchObject([{ onHand: 5 }]);
      expect(inventory.giftCards).toMatchObject([{ balance: 300 }]);
    });
    yield* reversed;
    expect(yield* orders.site.byCheckout({ checkoutId }, buyer)).toMatchObject({ refunded: 0 });

    const { nextKey } = balance;
    if (!nextKey) throw new Error("Staff can't refund again");
    const again = { checkoutId, idempotencyKey: nextKey, amount: 2220 };
    expect(yield* checkout.refund(again)).toEqual({ status: "succeeded", refunded: 2220 });
    yield* checkout.drain();
    expect(yield* checkout.balance(checkoutId)).toMatchObject({ full: true, applying: false });
    yield* reversed;
    expect(yield* orders.site.byCheckout({ checkoutId }, buyer)).toMatchObject({ refunded: 2220 });
  }),
);

it.effect("a merchant's notice of a staff refund settles that refund instead of adding one", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* paidBasket;
    merchant.loseRefundReply = true;
    const refund = { checkoutId, idempotencyKey: "goodwill", amount: 500 };
    expect(yield* checkout.refund(refund)).toEqual({ status: "pending", refunded: 0 });
    const { current } = merchant.session(checkoutId);
    if (current.status !== "paid") throw new Error(current.status);
    expect(yield* checkout.reconcile(checkoutId)).toMatchObject({ refunded: 500 });
    expect(yield* checkout.refund(refund)).toEqual({ status: "succeeded", refunded: 500 });
    expect((yield* checkout.balance(checkoutId)).attempts).toHaveLength(1);
    expect(merchant.issued.size).toBe(1);
  }),
);

it.effect("reconciling after a restore finds refunds the database has forgotten", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* paidBasket;
    yield* checkout.refund({ checkoutId, idempotencyKey: "all", amount: 2220 });
    yield* Effect.promise(() => env.DB.exec("DELETE FROM payments_refunds"));
    merchant.unavailable = true;
    expect(yield* checkout.reconcile(checkoutId)).toEqual({ status: "unreachable" });
    merchant.unavailable = false;
    expect(yield* checkout.reconcile(checkoutId)).toMatchObject({
      status: "paid",
      refunded: 2220,
    });
    yield* checkout.drain();
    expect(yield* access.resources("kim")).toEqual(new Set());
    expect(merchant.issued.size).toBe(1);
  }),
);

it.effect("a dispute for the whole charge after a partial refund counts the charge once", () =>
  Effect.gen(function* () {
    const { checkout, merchant, orders, checkoutId } = yield* paidBasket;
    yield* checkout.refund({ checkoutId, idempotencyKey: "goodwill", amount: 500 });
    yield* checkout.drain();
    const dispute = { id: "dp_1", kind: "dispute", amount: 2220, status: "succeeded" } as const;
    expect(yield* checkout.webhook(merchant.reverse(checkoutId, dispute))).toBe(true);
    yield* checkout.drain();
    expect(yield* checkout.balance(checkoutId)).toMatchObject({
      refunded: 2220,
      full: true,
      applying: false,
    });
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "cancelled",
      refunded: 2220,
    });
  }),
);

it.effect("a refund saved as refused counts once the merchant says it was paid", () =>
  Effect.gen(function* () {
    const { checkout, merchant, orders, checkoutId } = yield* paidBasket;
    merchant.loseRefundReply = true;
    const half = { checkoutId, idempotencyKey: "half", amount: 1110 };
    expect(yield* checkout.refund(half)).toEqual({ status: "pending", refunded: 0 });
    vi.spyOn(merchant.refunds, "start").mockResolvedValueOnce({ status: "rejected" });
    expect(yield* checkout.refund(half)).toEqual({ status: "failed", refunded: 0 });

    merchant.reported = { status: "pending" };
    yield* checkout.reconcile(checkoutId);
    expect(yield* checkout.balance(checkoutId)).toMatchObject({ pending: 1110, nextKey: null });
    merchant.reported = {};
    yield* checkout.reconcile(checkoutId);
    yield* checkout.drain();
    expect(yield* checkout.balance(checkoutId)).toMatchObject({
      refunded: 1110,
      applying: false,
      attempts: [{ status: "succeeded", applied: true }],
    });
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({ refunded: 1110 });
  }),
);
