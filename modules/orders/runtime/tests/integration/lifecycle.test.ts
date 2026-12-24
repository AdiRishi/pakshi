import { expect, it } from "@effect/vitest";
import type { Json } from "@pakshi/runtime";
import { Effect } from "effect";

import { edit, open, parcel, place, Stock, update } from "../orders.ts";

it.effect("staff pack, dispatch and deliver an order, and can't cancel one that has left", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    expect(yield* orders.staff.update({ ...edit(packed), action: "deliver" })).toEqual({
      status: "invalid",
    });
    const sent = { ...edit(packed), action: "dispatch", tracking: "GB1" } as const;
    const dispatched = yield* update(orders, sent);
    expect(yield* orders.staff.update({ ...edit(dispatched), action: "cancel" })).toEqual({
      status: "invalid",
    });
    yield* update(orders, { ...edit(dispatched), action: "deliver" });
    expect(yield* orders.get(placed, parcel.buyer)).toMatchObject({
      status: "delivered",
      tracking: "GB1",
    });
  }),
);

it.effect("the site hears once about each change that was saved, also after a lost reply", () =>
  Effect.gen(function* () {
    const heard: Json[] = [];
    let replies = 0;
    const orders = yield* open({
      async onChange(event) {
        heard.push(event);
        if (!replies++) throw new Error("The reply got lost.");
        return null;
      },
    });
    const placed = yield* place(orders, parcel);
    const pack = { ...edit(placed), action: "pack" } as const;
    // Two members of staff act on the same page. Only one of them can win.
    const [packed, cancelled] = yield* Effect.all(
      [orders.staff.update(pack), orders.staff.update({ ...pack, action: "cancel" })],
      { concurrency: 2 },
    );
    expect([packed.status, cancelled.status].sort()).toEqual(["conflict", "updated"]);
    yield* orders.work();
    const activity = JSON.stringify(yield* orders.activity());
    expect(activity).toContain("The reply got lost.");
    expect(activity).not.toContain(parcel.contact.email);
    yield* orders.work();
    const change = packed.status === "updated" ? "packed" : "cancelled";
    const { contact } = parcel;
    const payload = { change, order: { number: 1, status: change, contact } };
    expect(heard).toMatchObject([{ payload }, { payload }]);
  }),
);

it.effect("the site hears about a parcel with its tracking number, and about money sent back", () =>
  Effect.gen(function* () {
    const heard: Json[] = [];
    const orders = yield* open({ onChange: async (event) => (heard.push(event), null) });
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    heard.length = 0;
    yield* update(orders, { ...edit(packed), action: "dispatch", tracking: "GB1" });
    yield* orders.refund({ ...parcel, refunded: 500, change: 1 });
    // The bank returned that refund to the shop, so the buyer has less than they were told.
    yield* orders.refund({ ...parcel, refunded: 0, change: 2 });
    // This one was refunded and sent back before there was an order.
    const late = { ...parcel, checkoutId: "checkout-9", paymentId: "pay-9" };
    yield* place(orders, late);
    yield* orders.refund({ ...late, refunded: 0, change: 2 });
    yield* orders.work();
    expect(heard).toMatchObject([
      { payload: { change: "dispatched", order: { status: "dispatched", tracking: "GB1" } } },
      { payload: { change: "refunded", order: { status: "dispatched", refunded: 500 } } },
    ]);
  }),
);

it.effect("returns restock only the physical quantities received, once", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const orders = yield* open({ stock });
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    const sent = yield* update(orders, { ...edit(packed), action: "dispatch" });
    const delivered = yield* update(orders, { ...edit(sent), action: "deliver" });
    const one = [{ variantId: "map", quantity: 1 }];
    const first = update(orders, { ...edit(delivered), action: "return", lines: one });
    const [partial] = yield* Effect.all([first, first], { concurrency: 2 });
    // One of the two maps cost £7.69 of £15.39 after its discounts and tax.
    expect(partial).toMatchObject({
      status: "partiallyReturned",
      returned: one,
      returnedValue: 769,
    });
    for (const line of [
      { variantId: "audio", quantity: 1 },
      { variantId: "map", quantity: 2 },
    ])
      expect(
        yield* orders.staff.update({ ...edit(partial), action: "return", lines: [line] }),
      ).toEqual({ status: "invalid" });
    const rest = [...one, { variantId: "guide", quantity: 1 }];
    expect(
      yield* update(orders, { ...edit(partial), action: "return", lines: rest }),
    ).toMatchObject({ status: "returned", returnedValue: 1939 });
    expect(stock.restored()).toMatchObject([
      { quoteId: "quote-7", reason: "return", lines: one },
      { quoteId: "quote-7", reason: "return", lines: rest },
    ]);
  }),
);

it.effect("goods that come back while the shop is switched off go to stock once it is back", () =>
  Effect.gen(function* () {
    const without = yield* open();
    const placed = yield* place(without, parcel);
    yield* update(without, { ...edit(placed), action: "cancel" });
    expect(yield* without.staff.get(placed)).toMatchObject({ stockReturn: "pending" });
    const stock = new Stock();
    const orders = yield* open({ stock });
    yield* orders.resume();
    expect(stock.restored()).toHaveLength(1);
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: null });
  }),
);

it.effect("staff can try again if the shop refused the goods of a cancelled order", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const orders = yield* open({ stock });
    stock.refuses = true;
    const placed = yield* place(orders, parcel);
    yield* update(orders, { ...edit(placed), action: "cancel" });
    yield* orders.giveUp();
    expect((yield* orders.staff.list()).items).toMatchObject([
      { status: "cancelled", stockReturn: "failed" },
    ]);

    stock.refuses = false;
    expect(yield* orders.staff.restock(placed)).toEqual({ started: true });
    yield* orders.work();
    yield* orders.refund({ ...parcel, refunded: parcel.amount, change: 1 });
    yield* orders.work();
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: null });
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
