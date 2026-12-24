import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { edit, map, open, parcel, place, Stock, update } from "../orders.ts";

it.effect("a guest can collect a packed map and return it without a shop", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const placed = yield* place(orders, map);
    expect(yield* orders.staff.update({ ...edit(placed), action: "collect" })).toEqual({
      status: "invalid",
    });
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    expect(yield* orders.staff.update({ ...edit(packed), action: "dispatch" })).toEqual({
      status: "invalid",
    });
    const collected = yield* update(orders, { ...edit(packed), action: "collect" });
    expect(collected.status).toBe("collected");
    expect(yield* orders.staff.update({ ...edit(collected), action: "cancel" })).toEqual({
      status: "invalid",
    });
    const returned = yield* update(orders, {
      ...edit(collected),
      action: "return",
      lines: [{ variantId: "map", quantity: 1 }],
    });
    expect(returned).toMatchObject({ status: "returned", refunded: 0, stockReturn: null });
    expect(yield* orders.fulfil(map)).toBe(placed.orderId);
    expect(yield* orders.get({ orderId: placed.orderId }, map.buyer)).toMatchObject({
      status: "returned",
      returned: [{ variantId: "map", quantity: 1 }],
    });
  }),
);

it.effect("only one operator can act on a revision and either can retry the winning change", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const orders = yield* open({ stock });
    const placed = yield* place(orders, parcel);
    const pack = orders.staff.update({ ...edit(placed), action: "pack" });
    const cancel = orders.staff.update({ ...edit(placed), action: "cancel" });
    const [a, b] = yield* Effect.all([pack, cancel], { concurrency: 2 });
    expect([a.status, b.status].sort()).toEqual(["conflict", "updated"]);
    expect(yield* pack).toEqual(a);
    expect(yield* cancel).toEqual(b);
    const packed = a.status === "updated";
    expect(yield* orders.staff.get(placed)).toMatchObject({
      status: packed ? "packed" : "cancelled",
    });
    yield* orders.work();
    expect(stock.restored()).toHaveLength(packed ? 0 : 1);
  }),
);

it.effect("only a packed shipment can be dispatched, tracked and delivered", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    for (const action of ["collect", "deliver"] as const) {
      expect(yield* orders.staff.update({ ...edit(packed), action })).toEqual({
        status: "invalid",
      });
    }
    const dispatched = yield* update(orders, {
      ...edit(packed),
      action: "dispatch",
      tracking: "GB1",
    });
    expect(dispatched).toMatchObject({ status: "dispatched", tracking: "GB1" });
    expect(yield* orders.staff.update({ ...edit(dispatched), action: "cancel" })).toEqual({
      status: "invalid",
    });
    const tracked = yield* update(orders, {
      ...edit(dispatched),
      action: "track",
      tracking: "GB2",
    });
    const delivered = yield* update(orders, { ...edit(tracked), action: "deliver" });
    expect(yield* orders.get({ orderId: delivered.orderId }, parcel.buyer)).toMatchObject({
      status: "delivered",
      tracking: "GB2",
    });
    expect((yield* orders.staff.list({ status: "delivered", q: "GB2" })).items).toMatchObject([
      { orderId: placed.orderId, title: "Printed map" },
    ]);
    expect(
      yield* orders.staff.update({ ...edit(delivered), action: "track", tracking: "GB3" }),
    ).toEqual({
      status: "invalid",
    });
  }),
);

it.effect("returns restock only the physical quantities received, once per accepted revision", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const orders = yield* open({ stock });
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    const sent = yield* update(orders, { ...edit(packed), action: "dispatch" });
    const one = [{ variantId: "map", quantity: 1 }];
    expect(yield* orders.staff.update({ ...edit(sent), action: "return", lines: one })).toEqual({
      status: "invalid",
    });
    const delivered = yield* update(orders, { ...edit(sent), action: "deliver" });
    const first = update(orders, { ...edit(delivered), action: "return", lines: one });
    const [partial, replay] = yield* Effect.all([first, first], { concurrency: 2 });
    expect(replay.revision).toBe(partial.revision);
    // One of the two maps cost £7.69 of £15.39 after its discounts and tax.
    expect(partial).toMatchObject({
      status: "partiallyReturned",
      returned: one,
      returnedValue: 769,
    });
    const none = [{ variantId: "guide", quantity: 0 }];
    expect(
      yield* Effect.flip(orders.staff.update({ ...edit(partial), action: "return", lines: none })),
    ).toMatchObject({ _tag: "InvalidInput" });
    for (const lines of [
      [{ variantId: "audio", quantity: 1 }],
      [{ variantId: "map", quantity: 2 }],
      [...one, ...one],
    ]) {
      expect(yield* orders.staff.update({ ...edit(partial), action: "return", lines })).toEqual({
        status: "invalid",
      });
    }
    const rest = [...one, { variantId: "guide", quantity: 1 }];
    const returned = yield* update(orders, { ...edit(partial), action: "return", lines: rest });
    expect(returned).toMatchObject({
      status: "returned",
      refunded: 0,
      returnedValue: 1939,
      returned: [
        { variantId: "map", quantity: 2 },
        { variantId: "guide", quantity: 1 },
      ],
    });
    expect(stock.restored()).toMatchObject([
      { quoteId: "quote-7", reason: "return", lines: one },
      { quoteId: "quote-7", reason: "return", lines: rest },
    ]);
  }),
);

it.effect("goods that come back while the shop is switched off go to stock once it is back", () =>
  Effect.gen(function* () {
    const without = yield* open();
    const cancelled = yield* place(without, parcel);
    yield* update(without, { ...edit(cancelled), action: "cancel" });
    const refunded = { ...parcel, checkoutId: "checkout-3", paymentId: "pay-3" };
    const second = yield* place(without, refunded);
    yield* without.refund({ ...refunded, refunded: refunded.amount, change: 1 });
    yield* without.work();
    for (const order of [cancelled, second])
      expect(yield* without.staff.get(order)).toMatchObject({
        status: "cancelled",
        stockReturn: "pending",
      });

    const stock = new Stock();
    const orders = yield* open({ stock });
    yield* orders.resume();
    const lines = [
      { variantId: "map", quantity: 2 },
      { variantId: "guide", quantity: 1 },
    ];
    const returned = { quoteId: "quote-7", reason: "refund", lines };
    expect(stock.restored()).toMatchObject([returned, returned]);
    for (const order of [cancelled, second])
      expect(yield* orders.staff.get(order)).toMatchObject({ stockReturn: null });
  }),
);
