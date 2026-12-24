import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeOrders, type StockRestoration } from "../../src/index.ts";
import { edit, map, parcel, place, setup, update, withStock } from "../orders.ts";

const refund = { ...parcel, refundId: "refund-1", refunded: 500, change: 1 };
const full = { ...parcel, refundId: "refund-2", refunded: 2850, change: 2 };

it.effect("an early refund stays retryable and only matching payment evidence can apply", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
    expect(yield* Effect.flip(orders.onRefund(refund))).toBe("missing");
    const placed = yield* place(orders, parcel);
    for (const mismatch of [
      { paymentId: "pay-1" },
      { buyer: map.buyer },
      { amount: 2849 },
      { currency: "USD" },
    ]) {
      expect(yield* Effect.flip(orders.onRefund({ ...refund, ...mismatch }))).toBe("conflict");
    }
    for (const refunded of [-1, 100.5, 2851]) {
      expect(yield* Effect.flip(orders.onRefund({ ...refund, refunded }))).toBe("invalid");
    }
    expect(yield* orders.staff.get(placed)).toMatchObject({ refunds: [], refunded: 0 });
    yield* orders.onRefund(refund);
    expect(yield* orders.staff.get(placed)).toMatchObject({
      status: "placed",
      refunded: 500,
      refunds: [{ refundId: "refund-1", refunded: 500 }],
    });
    expect(yield* orders.staff.update({ ...edit(placed), action: "pack" })).toEqual({
      status: "conflict",
    });
  }),
);

it.effect(
  "late and repeated refund totals cannot double count, regress or reopen a packed order",
  () =>
    Effect.gen(function* () {
      const { orders, restored } = yield* withStock;
      const placed = yield* place(orders, parcel);
      const packed = yield* update(orders, { ...edit(placed), action: "pack" });
      yield* orders.onRefund(refund);
      expect(yield* orders.staff.get(packed)).toMatchObject({ status: "packed", refunded: 500 });
      expect(restored()).toEqual([]);
      yield* Effect.all([orders.onRefund(full), orders.onRefund(full)], { concurrency: 2 });
      yield* orders.onRefund({ ...refund, refunded: 2850 });
      yield* orders.onRefund(refund);
      yield* orders.fulfil(parcel);
      const order = yield* orders.staff.get(packed);
      expect(order).toMatchObject({ status: "cancelled", amount: 2850, refunded: 2850 });
      expect(order?.refunds).toHaveLength(2);
      expect(order?.refunds).toEqual(
        expect.arrayContaining([
          { refundId: "refund-1", refunded: 2850 },
          { refundId: "refund-2", refunded: 2850 },
        ]),
      );
      expect(restored()).toMatchObject([
        {
          orderId: placed.orderId,
          checkoutId: "checkout-2",
          reference: "quote-7",
          reason: "refund",
          lines: [
            { variantId: "map", quantity: 2 },
            { variantId: "guide", quantity: 1 },
          ],
        },
      ]);
      const read = yield* orders.site.get({ orderId: placed.orderId }, parcel.buyer);
      expect(read).toMatchObject({ status: "cancelled", refunded: 2850 });
      expect(read).not.toHaveProperty("refunds");
    }),
);

it.effect("a refund racing dispatch cannot put shipped goods back in stock", () =>
  Effect.gen(function* () {
    const { orders, restored } = yield* withStock;
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    const [dispatch] = yield* Effect.all(
      [orders.staff.update({ ...edit(packed), action: "dispatch" }), orders.onRefund(full)],
      { concurrency: 2 },
    );
    const order = yield* orders.staff.get(placed);
    expect(order?.refunded).toBe(2850);
    if (dispatch.status === "updated") {
      expect(order?.status).toBe("dispatched");
      expect(restored()).toEqual([]);
    } else {
      expect(dispatch.status).toBe("conflict");
      expect(order?.status).toBe("cancelled");
      expect(restored()).toMatchObject([{ reason: "refund" }]);
    }
  }),
);

it.effect("a full refund after dispatch leaves goods out of stock until returned", () =>
  Effect.gen(function* () {
    const { orders, restored } = yield* withStock;
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    yield* update(orders, { ...edit(packed), action: "dispatch" });
    yield* orders.onRefund(full);
    const sent = yield* orders.staff.get(placed);
    if (!sent) throw new Error("Missing dispatch");
    expect(sent).toMatchObject({ status: "dispatched", refunded: 2850 });
    expect(restored()).toEqual([]);
    const delivered = yield* update(orders, { ...edit(sent), action: "deliver" });
    const lines = [{ variantId: "guide", quantity: 1 }];
    yield* update(orders, { ...edit(delivered), action: "return", lines });
    expect(restored()).toMatchObject([{ reason: "return", lines }]);
  }),
);

it.effect(
  "a cancellation survives a lost stock reply and a later refund without restoring twice",
  () =>
    Effect.gen(function* () {
      const stock = new Map<string, StockRestoration>();
      const restore = (request: StockRestoration) =>
        Effect.sync(() => {
          stock.set(request.idempotencyKey, request);
        });
      const orders = makeOrders({
        db: env.DB,
        restoreStock: (request) => Effect.andThen(restore(request), Effect.fail("lost reply")),
      });
      yield* orders.initialize();
      const placed = yield* place(orders, parcel);
      const cancelled = yield* update(orders, { ...edit(placed), action: "cancel" });
      expect(cancelled).toMatchObject({ status: "cancelled", refunded: 0, stockPending: true });
      expect((yield* orders.staff.list({ status: "cancelled" })).items).toMatchObject([
        { orderId: placed.orderId, stockPending: true },
      ]);
      const resumed = makeOrders({ db: env.DB, restoreStock: restore });
      yield* TestClock.adjust("31 seconds");
      yield* resumed.drain();
      expect(yield* resumed.staff.get(placed)).toMatchObject({ stockPending: false });
      yield* resumed.onRefund(full);
      expect(yield* resumed.staff.get(placed)).toMatchObject({
        status: "cancelled",
        refunded: 2850,
      });
      expect([...stock.values()]).toMatchObject([
        {
          reference: "quote-7",
          lines: [
            { variantId: "map", quantity: 2 },
            { variantId: "guide", quantity: 1 },
          ],
        },
      ]);
    }),
);

it.effect("a lower total from a later change only corrects the number the buyer sees", () =>
  Effect.gen(function* () {
    const { orders, restored } = yield* withStock;
    const { orderId } = yield* place(orders, parcel);
    yield* orders.onRefund(full);
    const returned = { ...full, refunded: 500, change: 3 };
    yield* orders.onRefund(returned);
    yield* orders.onRefund(full);
    yield* orders.onRefund(refund);
    expect(yield* orders.site.get({ orderId }, parcel.buyer)).toMatchObject({
      status: "cancelled",
      refunded: 500,
    });
    yield* orders.onRefund({ ...returned, refunded: 0, change: 4 });
    expect(yield* orders.site.get({ orderId }, parcel.buyer)).toMatchObject({ refunded: 0 });
    yield* orders.onRefund({ ...full, change: 5 });
    expect(yield* orders.site.get({ orderId }, parcel.buyer)).toMatchObject({ refunded: 2850 });
    expect(restored()).toHaveLength(1);
  }),
);
