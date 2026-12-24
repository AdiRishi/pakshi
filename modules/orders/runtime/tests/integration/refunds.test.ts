import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { edit, map, open, parcel, place, Stock, update } from "../orders.ts";

const refund = { ...parcel, refunded: 500, change: 1 };
const full = { ...parcel, refunded: 2850, change: 2 };

it.effect("an early refund stays retryable and only matching payment evidence can apply", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    expect((yield* Effect.flip(orders.refund(refund))).message).toBe(
      "This checkout has no order yet.",
    );
    const placed = yield* place(orders, parcel);
    for (const mismatch of [
      { paymentId: "pay-1" },
      { buyer: map.buyer },
      { amount: 2849 },
      { currency: "USD" },
    ]) {
      expect((yield* Effect.flip(orders.refund({ ...refund, ...mismatch }))).message).toBe(
        "The refund belongs to a different payment.",
      );
    }
    for (const refunded of [-1, 100.5, 2851]) {
      expect((yield* Effect.flip(orders.refund({ ...refund, refunded }))).message).toBe(
        "Invalid refund.",
      );
    }
    expect(yield* orders.staff.get(placed)).toMatchObject({ refunded: 0 });
    yield* orders.refund(refund);
    expect(yield* orders.staff.get(placed)).toMatchObject({
      status: "placed",
      refunded: 500,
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
      const stock = new Stock();
      const orders = yield* open({ stock });
      const other = { ...parcel, checkoutId: "checkout-3", paymentId: "pay-3" };
      const untouched = yield* place(orders, other);
      const placed = yield* place(orders, parcel);
      const packed = yield* update(orders, { ...edit(placed), action: "pack" });
      yield* orders.refund(refund);
      expect(yield* orders.staff.get(packed)).toMatchObject({ status: "packed", refunded: 500 });
      yield* orders.work();
      expect(stock.restored()).toEqual([]);
      yield* Effect.all([orders.refund(full), orders.refund(full)], { concurrency: 2 });
      yield* orders.refund({ ...refund, refunded: 2850 });
      yield* orders.refund(refund);
      yield* orders.fulfil(parcel);
      const order = yield* orders.staff.get(packed);
      expect(order).toMatchObject({ status: "cancelled", amount: 2850, refunded: 2850 });
      yield* orders.work();
      expect(stock.restored()).toMatchObject([
        {
          quoteId: "quote-7",
          reason: "refund",
          lines: [
            { variantId: "map", quantity: 2 },
            { variantId: "guide", quantity: 1 },
          ],
        },
      ]);
      const read = yield* orders.get({ orderId: placed.orderId }, parcel.buyer);
      expect(read).toMatchObject({ status: "cancelled", refunded: 2850 });
      expect(read).not.toHaveProperty("buyer");
      expect(yield* orders.staff.get(untouched)).toEqual(untouched);
    }),
);

it.effect("a refund racing dispatch cannot put shipped goods back in stock", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const orders = yield* open({ stock });
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    const [dispatch] = yield* Effect.all(
      [orders.staff.update({ ...edit(packed), action: "dispatch" }), orders.refund(full)],
      { concurrency: 2 },
    );
    const order = yield* orders.staff.get(placed);
    expect(order?.refunded).toBe(2850);
    if (dispatch.status === "updated") {
      expect(order?.status).toBe("dispatched");
      yield* orders.work();
      expect(stock.restored()).toEqual([]);
    } else {
      expect(dispatch.status).toBe("conflict");
      expect(order?.status).toBe("cancelled");
      yield* orders.work();
      expect(stock.restored()).toMatchObject([{ reason: "refund" }]);
    }
  }),
);

it.effect("a full refund after dispatch leaves goods out of stock until returned", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const orders = yield* open({ stock });
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    yield* update(orders, { ...edit(packed), action: "dispatch" });
    yield* orders.refund(full);
    const sent = yield* orders.staff.get(placed);
    if (!sent) throw new Error("Missing dispatch");
    expect(sent).toMatchObject({ status: "dispatched", refunded: 2850 });
    yield* orders.work();
    expect(stock.restored()).toEqual([]);
    const delivered = yield* update(orders, { ...edit(sent), action: "deliver" });
    const lines = [{ variantId: "guide", quantity: 1 }];
    yield* update(orders, { ...edit(delivered), action: "return", lines });
    yield* orders.work();
    expect(stock.restored()).toMatchObject([{ reason: "return", lines }]);
  }),
);

it.effect(
  "a cancellation survives a lost stock reply and a later refund without restoring twice",
  () =>
    Effect.gen(function* () {
      const stock = new Stock();
      const orders = yield* open({ stock });
      stock.loseReply = true;
      const placed = yield* place(orders, parcel);
      yield* update(orders, { ...edit(placed), action: "cancel" });
      expect((yield* orders.staff.list({ status: "cancelled" })).items).toMatchObject([
        { orderId: placed.orderId, stockReturn: "pending" },
      ]);
      stock.loseReply = false;
      yield* orders.work();
      expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: null });
      yield* orders.refund(full);
      yield* orders.work();
      expect(yield* orders.staff.get(placed)).toMatchObject({
        status: "cancelled",
        refunded: 2850,
      });
      yield* orders.work();
      expect(stock.restored()).toMatchObject([
        {
          quoteId: "quote-7",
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
    const stock = new Stock();
    const orders = yield* open({ stock });
    const { orderId } = yield* place(orders, parcel);
    yield* orders.refund(full);
    const returned = { ...full, refunded: 500, change: 3 };
    yield* orders.refund(returned);
    yield* orders.refund(full);
    yield* orders.refund(refund);
    expect(yield* orders.get({ orderId }, parcel.buyer)).toMatchObject({
      status: "cancelled",
      refunded: 500,
    });
    yield* orders.refund({ ...returned, refunded: 0, change: 4 });
    expect(yield* orders.get({ orderId }, parcel.buyer)).toMatchObject({ refunded: 0 });
    yield* orders.refund({ ...full, change: 5 });
    expect(yield* orders.get({ orderId }, parcel.buyer)).toMatchObject({ refunded: 2850 });
    yield* orders.work();
    expect(stock.restored()).toHaveLength(1);
  }),
);

it.effect(
  "a full refund that a later change has replaced leaves a packed order's goods alone",
  () =>
    Effect.gen(function* () {
      const stock = new Stock();
      const orders = yield* open({ stock });
      const placed = yield* place(orders, parcel);
      yield* update(orders, { ...edit(placed), action: "pack" });
      yield* orders.refund({ ...refund, change: 3 });
      yield* orders.refund(full);
      yield* orders.work();
      expect(yield* orders.staff.get(placed)).toMatchObject({ status: "packed", refunded: 500 });
      expect(stock.restored()).toEqual([]);
    }),
);
