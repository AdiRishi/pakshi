import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { makeOrders, type StockRestoration } from "../../src/index.ts";
import { edit, map, parcel, place, setup, update } from "../orders.ts";

it.effect("a guest can collect a packed map and return it without a shop", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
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
    expect(returned).toMatchObject({ status: "returned", refunded: 0, stockPending: false });
    expect(yield* orders.fulfil(map)).toBe(placed.orderId);
    expect(yield* orders.site.get({ orderId: placed.orderId }, map.buyer)).toMatchObject({
      status: "returned",
      returned: [{ variantId: "map", quantity: 1 }],
    });
  }),
);

it.effect("only one operator can act on a revision and either can retry the winning change", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
    const placed = yield* place(orders, parcel);
    const pack = orders.staff.update({ ...edit(placed), action: "pack" });
    const cancel = orders.staff.update({ ...edit(placed), action: "cancel" });
    const [a, b] = yield* Effect.all([pack, cancel], { concurrency: 2 });
    expect([a.status, b.status].sort()).toEqual(["conflict", "updated"]);
    expect(yield* pack).toEqual(a);
    expect(yield* cancel).toEqual(b);
  }),
);

it.effect("only a packed shipment can be dispatched, tracked and delivered", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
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
    expect(yield* orders.site.get({ orderId: delivered.orderId }, parcel.buyer)).toMatchObject({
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
    const stock = new Map<string, StockRestoration>();
    const orders = makeOrders({
      db: env.DB,
      restoreStock: (request) =>
        Effect.sync(() => {
          stock.set(request.idempotencyKey, request);
        }),
    });
    yield* orders.initialize();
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
    expect(partial).toMatchObject({ status: "partiallyReturned", returned: one });
    for (const lines of [
      [{ variantId: "audio", quantity: 1 }],
      [{ variantId: "map", quantity: 2 }],
      [{ variantId: "guide", quantity: 0 }],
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
      returned: [
        { variantId: "map", quantity: 2 },
        { variantId: "guide", quantity: 1 },
      ],
    });
    expect([...stock.values()]).toMatchObject([
      { reference: "quote-7", reason: "return", lines: one },
      { reference: "quote-7", reason: "return", lines: rest },
    ]);
  }),
);
