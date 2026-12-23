import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeOrders } from "../../src/index.ts";
import { map, parcel, setup } from "../orders.ts";

it.effect("simultaneous fulfilment creates a single guest order independent of checkout", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
    const [first, retry] = yield* Effect.all([orders.fulfil(map), orders.fulfil(map)], {
      concurrency: 2,
    });
    expect(first).not.toBe(map.checkoutId);
    expect(retry).toBe(first);
    yield* orders.initialize();
    expect(yield* orders.staff.list()).toMatchObject({
      items: [{ orderId: first, title: "Printed map", status: "placed", delivery: "collection" }],
      nextCursor: null,
    });
    const order = yield* orders.site.byCheckout({ checkoutId: "checkout-1" }, map.buyer);
    expect(order).toMatchObject({
      orderId: first,
      amount: 800,
      currency: "GBP",
      terms: { delivery: { label: "Clock tower" } },
    });
    expect(yield* orders.site.get({ orderId: first }, map.buyer)).toEqual(order);
    expect(yield* orders.site.byCheckout({ checkoutId: "checkout-1" }, null)).toBeNull();
    expect(yield* orders.site.byCheckout({ checkoutId: "checkout-1" }, parcel.buyer)).toBeNull();
  }),
);

it.effect("the complete opaque checkout identity distinguishes buyers with a shared prefix", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
    const issuer = "tenant/".repeat(40);
    const buyer = issuer + "robin";
    const orderId = yield* orders.fulfil({ ...map, buyer });
    expect(yield* orders.site.get({ orderId }, issuer + "alex")).toBeNull();
    expect(yield* orders.site.get({ orderId }, buyer)).toMatchObject({ orderId });
  }),
);

it.effect("a replay cannot replace the buyer, payment or accepted shipping terms", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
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
    for (const input of [{ buyer: map.buyer }, { paymentId: "pay-3" }, { terms: changed }]) {
      expect(yield* Effect.flip(orders.fulfil({ ...parcel, ...input }))).toBe("conflict");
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
        discount: 200,
        shipping: 300,
        tax: 250,
        taxMode: "exclusive",
        giftCard: 300,
      },
    });
  }),
);

it.effect("a restored checkout recovers its order ID without restoring access links", () =>
  Effect.gen(function* () {
    const original = yield* setup;
    const orderId = yield* original.fulfil(parcel);
    const link = yield* original.staff.issueLink({ orderId });
    if (!link) throw new Error("Missing order link");
    const restored = makeOrders({ db: env.RESTORED });
    yield* restored.initialize();
    expect(yield* restored.fulfil(parcel)).toBe(orderId);
    expect(yield* restored.site.get({ orderId, token: link.token }, null)).toBeNull();
  }),
);

it.effect("an order ID reveals no address without its owner or a current, scoped link", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
    const orderId = yield* orders.fulfil(parcel);
    const other = yield* orders.fulfil(map);
    const owner = yield* orders.site.get({ orderId }, parcel.buyer);
    expect(owner?.terms.delivery).toMatchObject({ address: { line1: "4 River St" } });
    expect(owner).not.toHaveProperty("buyer");
    expect(owner).not.toHaveProperty("paymentId");
    expect(yield* orders.site.get({ orderId }, null)).toBeNull();
    const forged = { orderId, buyer: parcel.buyer };
    expect(yield* orders.site.get(forged, null)).toBeNull();
    expect(yield* orders.site.get({ orderId }, map.buyer)).toBeNull();
    const link = yield* orders.staff.issueLink({ orderId });
    if (!link) throw new Error("Missing order link");
    expect(yield* orders.site.get({ orderId: other, token: link.token }, null)).toBeNull();
    expect(yield* orders.site.get({ orderId, token: link.token }, null)).toEqual(owner);
    const next = yield* orders.staff.issueLink({ orderId });
    if (!next) throw new Error("Missing replacement link");
    expect(yield* orders.site.get({ orderId, token: link.token }, null)).toBeNull();
    expect(yield* orders.site.get({ orderId, token: next.token }, null)).toEqual(owner);
    yield* TestClock.setTime(next.expiresAt);
    expect(yield* orders.site.get({ orderId, token: next.token }, null)).toBeNull();
  }),
);

it.effect("invalid quantities, currency or charges cannot create a paid order", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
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
      expect(yield* Effect.flip(orders.fulfil(input))).toBe("invalid");
    }
    expect((yield* orders.staff.list()).items).toEqual([]);
  }),
);

it.effect("a gift card can cover the entire order only when the saved charges balance", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
    const covered = { ...map, amount: 0, terms: { ...map.terms, giftCard: 800 } };
    expect(yield* Effect.flip(orders.fulfil({ ...map, amount: 0 }))).toBe("invalid");
    const orderId = yield* orders.fulfil(covered);
    expect(yield* orders.site.get({ orderId }, map.buyer)).toMatchObject({
      amount: 0,
      status: "placed",
      terms: { giftCard: 800 },
    });
  }),
);

it.effect("staff can page tied orders and search buyer, item and checkout fields", () =>
  Effect.gen(function* () {
    const orders = yield* setup;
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
    expect(yield* Effect.flip(orders.staff.list({ limit: 0 }))).toBe("invalid");
  }),
);

it.effect(
  "checking a purchase distinguishes missing, matching, conflicting and reversed orders without changing them",
  () =>
    Effect.gen(function* () {
      const orders = yield* setup;
      const { checkoutId } = parcel;
      expect(yield* orders.checkPurchase(checkoutId, parcel)).toBe("missing");
      expect((yield* orders.staff.list()).items).toEqual([]);
      const orderId = yield* orders.fulfil(parcel);
      expect(yield* orders.checkPurchase(checkoutId, parcel)).toBe("match");
      expect(yield* orders.checkPurchase(checkoutId, null)).toBe("conflict");
      expect(yield* orders.checkPurchase(checkoutId, { ...parcel, paymentId: "wrong" })).toBe(
        "conflict",
      );
      expect(yield* orders.checkPurchase(checkoutId, { ...parcel, buyer: "someone-else" })).toBe(
        "conflict",
      );
      expect(
        yield* orders.checkPurchase(checkoutId, {
          ...parcel,
          terms: { ...parcel.terms, delivery: map.terms.delivery },
        }),
      ).toBe("conflict");
      const order = yield* orders.staff.get({ orderId });
      if (!order) throw new Error("Missing order");
      expect(
        (yield* orders.staff.update({ orderId, revision: order.revision, action: "cancel" }))
          .status,
      ).toBe("updated");
      expect(yield* orders.checkPurchase(checkoutId, parcel)).toBe("reversed");
      expect(yield* orders.staff.get({ orderId })).toMatchObject({
        status: "cancelled",
        buyer: parcel.buyer,
      });
    }),
);
