import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { map, open, parcel } from "../orders.ts";

it.effect("a sale becomes one order, which no other sale can take over", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const [orderId, retry] = yield* Effect.all([orders.fulfil(map), orders.fulfil(map)], {
      concurrency: 2,
    });
    expect(retry).toBe(orderId);
    const elsewhere = { ...map.terms, delivery: { kind: "collection", label: "Ferry" } } as const;
    for (const change of [{ buyer: parcel.buyer }, { paymentId: "pay-3" }, { terms: elsewhere }])
      expect((yield* Effect.flip(orders.fulfil({ ...map, ...change }))).message).toBe(
        "This checkout already has a different order.",
      );
    expect((yield* orders.staff.list()).items).toMatchObject([
      { orderId, title: "Printed map", status: "placed", delivery: "collection" },
    ]);
    const checkout = { checkoutId: map.checkoutId };
    expect(yield* orders.byCheckout(checkout, map.buyer)).toMatchObject({
      orderId,
      amount: 800,
      currency: "GBP",
      terms: { delivery: { label: "Clock tower" } },
    });
    expect(yield* orders.byCheckout(checkout, null)).toBeNull();
    expect(yield* orders.byCheckout(checkout, parcel.buyer)).toBeNull();
  }),
);

it.effect("an order ID reveals no address without its owner or a current, scoped link", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const orderId = yield* orders.fulfil(parcel);
    const other = yield* orders.fulfil(map);
    const owner = yield* orders.get({ orderId }, parcel.buyer);
    expect(owner?.terms.delivery).toMatchObject({ address: { line1: "4 River St" } });
    expect(owner).not.toHaveProperty("buyer");
    expect(owner).not.toHaveProperty("paymentId");
    expect(yield* orders.get({ orderId }, null)).toBeNull();
    expect(yield* orders.get({ orderId, token: "guess" }, null)).toBeNull();
    expect(yield* orders.get({ orderId }, map.buyer)).toBeNull();
    const link = yield* orders.staff.issueLink({ orderId });
    if (!link) throw new Error("Missing order link");
    expect(yield* orders.get({ orderId: other, token: link.token }, null)).toBeNull();
    expect(yield* orders.get({ orderId, token: link.token }, null)).toEqual(owner);
    const next = yield* orders.staff.issueLink({ orderId });
    if (!next) throw new Error("Missing replacement link");
    expect(yield* orders.get({ orderId, token: link.token }, null)).toBeNull();
    expect(yield* orders.get({ orderId, token: next.token }, null)).toEqual(owner);
    yield* TestClock.setTime(next.expiresAt);
    expect(yield* orders.get({ orderId, token: next.token }, null)).toBeNull();
  }),
);

it.effect("only a sale whose amounts add up becomes an order", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    for (const input of [
      { ...map, amount: 801 },
      { ...map, amount: 0 },
      { ...parcel, terms: { ...parcel.terms, tax: 249 } },
      { ...parcel, terms: { ...parcel.terms, giftCard: 301 } },
    ])
      expect((yield* Effect.flip(orders.fulfil(input))).message).toBe(
        "The paid amounts do not add up to an order.",
      );
    expect((yield* orders.staff.list()).items).toEqual([]);
    yield* orders.fulfil({ ...map, amount: 0, terms: { ...map.terms, giftCard: 800 } });
    expect((yield* orders.staff.list()).items).toHaveLength(1);
  }),
);

it.effect("orders placed at the same moment get numbers of their own, without gaps", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const sales = Array.from({ length: 6 }, (_, index) => ({
      ...map,
      checkoutId: `sale-${index}`,
      paymentId: `payment-${index}`,
    }));
    // Payments hands every sale over twice.
    yield* Effect.forEach([...sales, ...sales], orders.fulfil, { concurrency: 12 });
    const { items } = yield* orders.staff.list();
    expect(new Set(items.map(({ number }) => number))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
  }),
);

it.effect("signed-in buyers see their own orders, newest first", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const placed: string[] = [];
    for (const name of ["first", "second", "third"]) {
      placed.unshift(yield* orders.fulfil({ ...map, checkoutId: name, paymentId: name }));
      yield* TestClock.adjust("1 second");
    }
    yield* orders.fulfil(parcel);
    const recent = yield* orders.list(map.buyer, { limit: 2 });
    const rest = yield* orders.list(map.buyer, { limit: 2, cursor: recent.nextCursor ?? "" });
    expect(rest.nextCursor).toBeNull();
    expect([...recent.items, ...rest.items].map(({ orderId }) => orderId)).toEqual(placed);
    expect(recent.items[0]).not.toHaveProperty("paymentId");
    expect((yield* orders.list("guest:stranger")).items).toEqual([]);
  }),
);

it.effect("staff can search orders by buyer or item, and page through them", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const first = yield* orders.fulfil(map);
    const second = yield* orders.fulfil(parcel);
    const page = yield* orders.staff.list({ q: "PRINTED", limit: 1 });
    const cursor = page.nextCursor ?? "";
    const next = yield* orders.staff.list({ q: "printed", cursor, limit: 1 });
    expect(next.nextCursor).toBeNull();
    expect([...page.items, ...next.items].map((order) => order.orderId).sort()).toEqual(
      [first, second].sort(),
    );
    for (const q of ["asha rao", "ASHA@walks", "cooper", "guidebook", "#2"])
      expect((yield* orders.staff.list({ q })).items).toMatchObject([{ orderId: second }]);
  }),
);

it.effect("the file for the bookkeeper has amounts that add up to what each buyer paid", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    yield* orders.fulfil(map);
    yield* orders.fulfil(parcel);
    const file = yield* orders.download({ q: "asha", language: "en", timeZone: "Europe/London" });
    const [heading, order, ...rest] = file.trimEnd().split("\r\n");
    expect(heading).toContain('"Goods, with tax","Delivery, with tax","Tax included"');
    expect(order).toContain(
      '2,"1970-01-01 01:00:00","placed","Asha Rao","asha@walks.example","GB","1 × Harbour Loop; 2 × Printed map; 1 × Guidebook",28.19,3.31,2.5,3,28.5,0,"GBP"',
    );
    expect(rest).toEqual([]);
  }),
);
