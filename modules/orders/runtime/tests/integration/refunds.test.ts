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
    expect((yield* Effect.flip(orders.refund({ ...refund, refunded: 2851 }))).message).toBe(
      "Invalid refund.",
    );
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

it.effect("a full refund cancels a packed order once, whatever order the totals arrive in", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const orders = yield* open({ stock });
    const other = { ...parcel, checkoutId: "checkout-3", paymentId: "pay-3" };
    const untouched = yield* place(orders, other);
    const placed = yield* place(orders, parcel);
    yield* update(orders, { ...edit(placed), action: "pack" });
    yield* orders.refund(refund);
    expect(yield* orders.staff.get(placed)).toMatchObject({ status: "packed", refunded: 500 });
    yield* Effect.all([orders.refund(full), orders.refund(full)], { concurrency: 2 });
    yield* orders.refund(refund);
    yield* orders.fulfil(parcel);
    expect(yield* orders.staff.get(placed)).toMatchObject({ status: "cancelled", refunded: 2850 });
    yield* orders.work();
    const lines = [
      { variantId: "map", quantity: 2 },
      { variantId: "guide", quantity: 1 },
    ];
    expect(stock.restored()).toMatchObject([{ quoteId: "quote-7", reason: "refund", lines }]);
    expect(yield* orders.staff.get(untouched)).toEqual(untouched);
    // The bank sent part of the money back to the shop.
    yield* orders.refund({ ...refund, change: 3 });
    expect(yield* orders.get(placed, parcel.buyer)).toMatchObject({ refunded: 500 });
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
