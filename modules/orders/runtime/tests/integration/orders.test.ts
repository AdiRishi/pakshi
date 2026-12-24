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
    for (const q of ["cooper", "guidebook"])
      expect((yield* orders.staff.list({ q })).items).toMatchObject([{ orderId: second }]);
  }),
);
