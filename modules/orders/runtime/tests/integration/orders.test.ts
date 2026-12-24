import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { map, open, parcel } from "../orders.ts";

it.effect("simultaneous fulfilment creates a single guest order independent of checkout", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const [first, retry] = yield* Effect.all([orders.fulfil(map), orders.fulfil(map)], {
      concurrency: 2,
    });
    expect(first).not.toBe(map.checkoutId);
    expect(retry).toBe(first);
    expect(yield* orders.staff.list()).toMatchObject({
      items: [{ orderId: first, title: "Printed map", status: "placed", delivery: "collection" }],
      nextCursor: null,
    });
    const order = yield* orders.byCheckout({ checkoutId: "checkout-1" }, map.buyer);
    expect(order).toMatchObject({
      orderId: first,
      amount: 800,
      currency: "GBP",
      terms: { delivery: { label: "Clock tower" } },
    });
    expect(yield* orders.get({ orderId: first }, map.buyer)).toEqual(order);
    expect(yield* orders.byCheckout({ checkoutId: "checkout-1" }, null)).toBeNull();
    expect(yield* orders.byCheckout({ checkoutId: "checkout-1" }, parcel.buyer)).toBeNull();
  }),
);

it.effect("the complete opaque checkout identity distinguishes buyers with a shared prefix", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const issuer = "user:" + "tenant/".repeat(40);
    const buyer = issuer + "robin";
    const orderId = yield* orders.fulfil({ ...map, buyer });
    expect(yield* orders.get({ orderId }, issuer + "alex")).toBeNull();
    expect(yield* orders.get({ orderId }, buyer)).toMatchObject({ orderId });
  }),
);

it.effect("a replay cannot replace the buyer, payment or accepted shipping terms", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const receipt = {
      ...parcel,
      offer: "cart",
      terms: { ...parcel.terms, delivery: { ...parcel.terms.delivery, revision: "method-1" } },
    };
    const orderId = yield* orders.fulfil(receipt);
    expect(yield* orders.fulfil(parcel)).toBe(orderId);
    const changed = {
      ...parcel.terms,
      delivery: map.terms.delivery,
    };
    for (const input of [
      { buyer: map.buyer },
      { paymentId: "pay-3" },
      { currency: "USD" },
      { terms: changed },
    ]) {
      expect((yield* Effect.flip(orders.fulfil({ ...parcel, ...input }))).message).toBe(
        "This checkout already has a different order.",
      );
    }
    expect(yield* orders.staff.get({ orderId })).toMatchObject({
      buyer: "user:robin",
      paymentId: "pay-2",
      amount: 2850,
      currency: "GBP",
      terms: {
        delivery: { kind: "shipping", address: { name: "Robin Cooper" } },
        lines: [
          { title: "Harbour Loop" },
          { quantity: 2, discountLabel: "Pair" },
          { unitPrice: 400 },
        ],
        subtotal: 2800,
        discount: 201,
        shipping: 301,
        tax: 250,
        taxMode: "exclusive",
        giftCard: 300,
      },
    });
  }),
);

it.effect("a restored checkout recovers its order ID without restoring access links", () =>
  Effect.gen(function* () {
    const original = yield* open();
    const orderId = yield* original.fulfil(parcel);
    const link = yield* original.staff.issueLink({ orderId });
    if (!link) throw new Error("Missing order link");
    const restored = yield* open({ db: env.RESTORED });
    expect(yield* restored.fulfil(parcel)).toBe(orderId);
    expect(yield* restored.get({ orderId, token: link.token }, null)).toBeNull();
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
    const forged = { orderId, buyer: parcel.buyer };
    for (const input of [forged, { orderId: "ord_1" }, { orderId, token: "guess" }, null])
      expect(yield* orders.ask("get", "guest:stranger", input)).toBeNull();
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

it.effect("invalid quantities, currency or charges cannot create a paid order", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const [line] = map.terms.lines;
    if (!line) throw new Error("Missing map");
    for (const input of [
      { ...map, amount: 801 },
      { ...map, currency: "gbp" },
      { ...map, terms: { ...map.terms, lines: [{ ...line, quantity: -1 }] } },
      { ...map, terms: { ...map.terms, lines: [{ ...line, kind: "access" as const }] } },
      { ...map, terms: { ...map.terms, lines: [line, line], subtotal: 1600, discount: 800 } },
      { ...parcel, terms: { ...parcel.terms, tax: 249 } },
      { ...parcel, terms: { ...parcel.terms, giftCard: 301 } },
    ]) {
      expect((yield* Effect.flip(orders.fulfil(input))).message).toBe(
        "The paid amounts do not add up to an order.",
      );
    }
    expect((yield* orders.staff.list()).items).toEqual([]);
  }),
);

it.effect("a gift card can cover the entire order only when the saved charges balance", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const covered = { ...map, amount: 0, terms: { ...map.terms, giftCard: 800 } };
    expect(yield* Effect.isFailure(orders.fulfil({ ...map, amount: 0 }))).toBe(true);
    const orderId = yield* orders.fulfil(covered);
    expect(yield* orders.get({ orderId }, map.buyer)).toMatchObject({
      amount: 0,
      status: "placed",
      terms: { giftCard: 800 },
    });
  }),
);

it.effect("staff can page tied orders and search buyer, item and checkout fields", () =>
  Effect.gen(function* () {
    const orders = yield* open();
    const first = yield* orders.fulfil(map);
    const second = yield* orders.fulfil(parcel);
    const page = yield* orders.staff.list({ q: "PRINTED", limit: 1 });
    if (!page.nextCursor) throw new Error("Missing next page");
    const next = yield* orders.staff.list({ q: "printed", cursor: page.nextCursor, limit: 1 });
    expect(next.nextCursor).toBeNull();
    expect([...page.items, ...next.items].map((order) => order.orderId).sort()).toEqual(
      [first, second].sort(),
    );
    for (const q of ["cooper", "guidebook", "checkout-2", second]) {
      expect((yield* orders.staff.list({ q })).items).toMatchObject([{ orderId: second }]);
    }
    expect((yield* orders.staff.list({ status: "dispatched" })).items).toEqual([]);
    expect(yield* Effect.flip(orders.staff.list({ limit: 0 }))).toMatchObject({
      _tag: "InvalidInput",
    });
  }),
);
