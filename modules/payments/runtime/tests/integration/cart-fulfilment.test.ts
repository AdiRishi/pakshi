import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { basket, orderFor } from "../basket.ts";
import { backup, buyer, ready, storefront } from "../storefront.ts";

const paidCart = Effect.gen(function* () {
  const { checkout, merchant, options } = yield* storefront();
  const claim = yield* basket(checkout);
  const restored = yield* backup(options);
  const { checkoutId } = yield* ready(checkout.confirm(claim));
  merchant.pay(checkoutId);
  yield* checkout.drain();
  const order = yield* orderFor(checkout, checkoutId);
  return { restored, order, claim, checkoutId, merchant };
});

it.effect("an order for another buyer stops recovery before stock, credit or access changes", () =>
  Effect.gen(function* () {
    const { restored, order, claim, checkoutId, merchant } = yield* paidCart;
    yield* restored.orders.fulfil({ ...order, buyer: "guest:other" });
    expect(yield* restored.webhook(merchant.notice(checkoutId))).toBe(true);
    yield* restored.drain();
    expect(yield* restored.inspectCart(claim)).toBe("order");
    expect(yield* restored.recover(claim)).toMatchObject({ status: "paid", fulfilment: "pending" });
    expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
    expect(yield* restored.commerce.staff.overview()).toMatchObject({
      stock: [{ held: 0, onHand: 5 }],
      giftCards: [{ held: 0, balance: 300 }],
    });
    expect(yield* restored.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    expect(yield* restored.orders.site.byCheckout({ checkoutId }, "guest:other")).toMatchObject({
      orderId: order.orderId,
    });
  }),
);

it.effect(
  "a grant for only part of a bundle prevents an order and leaves the original grant alone",
  () =>
    Effect.gen(function* () {
      const { restored, claim, checkoutId } = yield* paidCart;
      yield* restored.access.purchases.fulfil({
        checkoutId,
        customerId: claim.recipientId,
        resource: "beach",
      });
      expect(yield* restored.recover(claim)).toMatchObject({ status: "paid" });
      yield* restored.drain();
      expect(yield* restored.inspectCart(claim)).toBe("access");
      expect(yield* restored.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
      expect(yield* restored.commerce.accepted(claim)).toBeNull();
      expect(yield* restored.access.read.resources("kim")).toEqual(new Set(["beach"]));
    }),
);

it.effect(
  "matching order and access evidence lets recovery finish the missing sale and preserves packing",
  () =>
    Effect.gen(function* () {
      const { restored, order, claim, checkoutId } = yield* paidCart;
      const orderId = yield* restored.orders.fulfil(order);
      const prior = yield* orderFor(restored, checkoutId);
      const packed = yield* restored.orders.staff.update({
        orderId,
        revision: prior.revision,
        action: "pack",
      });
      if (packed.status !== "updated") throw new Error(packed.status);
      yield* restored.access.purchases.fulfil({
        checkoutId,
        customerId: claim.recipientId,
        resources: ["beach", "harbour-loop"],
      });
      expect(yield* restored.recover(claim)).toMatchObject({ status: "paid" });
      yield* restored.drain();
      yield* restored.drain();
      expect(yield* restored.recover(claim)).toMatchObject({ checkoutId, fulfilment: "fulfilled" });
      expect(yield* orderFor(restored, checkoutId)).toMatchObject({
        orderId: order.orderId,
        status: "packed",
        revision: packed.order.revision,
      });
      expect(yield* restored.access.read.resources("kim")).toEqual(
        new Set(["beach", "harbour-loop"]),
      );
      expect(yield* restored.commerce.staff.overview()).toMatchObject({
        stock: [{ held: 0, onHand: 3 }],
        giftCards: [{ held: 0, balance: 0 }],
      });
    }),
);

it.effect("a cancellation without its sale history cannot be replayed as a new stock debit", () =>
  Effect.gen(function* () {
    const { restored, order, claim, checkoutId } = yield* paidCart;
    const orderId = yield* restored.orders.fulfil(order);
    const prior = yield* orderFor(restored, checkoutId);
    const cancelled = yield* restored.orders.staff.update({
      orderId,
      revision: prior.revision,
      action: "cancel",
    });
    if (cancelled.status !== "updated") throw new Error(cancelled.status);
    expect(yield* restored.recover(claim)).toMatchObject({ status: "paid" });
    yield* restored.drain();
    expect(yield* restored.inspectCart(claim)).toBe("order");
    expect(yield* orderFor(restored, checkoutId)).toMatchObject({ status: "cancelled" });
    expect(yield* restored.commerce.staff.overview()).toMatchObject({
      stock: [{ held: 0, onHand: 5 }],
      giftCards: [{ held: 0, balance: 300 }],
    });
    expect(yield* restored.commerce.accepted(claim)).toBeNull();
  }),
);
