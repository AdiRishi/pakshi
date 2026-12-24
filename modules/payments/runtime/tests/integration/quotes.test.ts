import { expect, it } from "@effect/vitest";
import { Customers } from "@pakshi/customer-service";
import customersModule from "@pakshi/customers-runtime";
import { defineModule, type Json } from "@pakshi/runtime";
import { Merchant, RefundingMerchant } from "@repo/store-fixture";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { basket, orderFor, shop } from "../basket.ts";
import { access, buyer, ready } from "../storefront.ts";

/** The account's customer record, as if it had been replaced since. */
const customerCalled = (customerId: string) =>
  defineModule({
    name: "customers",
    options: Schema.Struct({}),
    provides: [Customers],
    migrations: customersModule.migrations,
    layer: () =>
      Layer.succeed(Customers, {
        resolve: () => Effect.succeed(customerId),
        lookup: () => Effect.succeed(customerId),
        userId: () => Effect.succeed(null),
      }),
    make: () => Effect.succeed({}),
  });

it.effect(
  "one accepted mixed quote keeps its prices, recipient and delivery through a release change",
  () =>
    Effect.gen(function* () {
      const site = yield* shop({ audio: () => ({ label: "Club discount", percentOff: 25 }) });
      const { merchant, checkout, deploy, commerce, orders } = site;
      const claim = yield* basket(site);
      expect(yield* checkout.confirm({ ...claim, buyer: "guest:other" })).toEqual({
        status: "blocked",
        reason: "missing",
      });
      const renamed = yield* deploy({ replacement: customerCalled("sally") });
      const gift = yield* renamed.commerce.site.prepare({ buyer, cartId: "walks" });
      if (gift.status !== "ready") throw new Error(gift.status);
      expect(yield* checkout.confirm({ ...claim, quoteId: gift.quote.id })).toEqual({
        status: "blocked",
        reason: "changed",
      });
      const attempts = yield* Effect.all([checkout.confirm(claim), checkout.confirm(claim)], {
        concurrency: 2,
      });
      const result = yield* ready(checkout.confirm(claim));
      const { checkoutId } = result;
      for (const attempt of attempts) expect(attempt).toMatchObject({ checkoutId });
      expect(merchant.sessions.size).toBe(1);
      expect(merchant.session(checkoutId).request).toMatchObject({ amount: 2000, currency: "GBP" });
      expect((yield* commerce.staff.overview()).stock).toMatchObject([{ onHand: 5, held: 2 }]);
      expect(yield* orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();

      yield* TestClock.adjust("10 minutes");
      const events: Json[] = [];
      const later = yield* deploy({
        merchants: [new Merchant("replacement"), merchant],
        discounts: {
          audio: () => {
            throw new Error("The old calculator has been withdrawn");
          },
        },
        onPaid: async (event) => void events.push(event),
      });
      expect(yield* later.confirm(claim)).toEqual(result);
      merchant.pay(checkoutId);
      expect(yield* later.webhook(merchant.notice(checkoutId))).toBe(true);
      yield* Effect.all([later.drain(), later.drain()], { concurrency: 2 });
      yield* later.drain();
      expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop", "beach"]));
      const saved = yield* orderFor(orders, checkoutId);
      expect(saved).toMatchObject({
        buyer,
        amount: 2000,
        status: "placed",
        terms: {
          reference: claim.quoteId,
          subtotal: 2200,
          discount: 200,
          shipping: 100,
          tax: 200,
          taxMode: "exclusive",
          giftCard: 300,
          lines: [
            { kind: "physical", quantity: 2, title: "Printed map" },
            { kind: "access", title: "Harbour Loop", discountLabel: "Club discount" },
            { kind: "access", title: "Beach walk" },
          ],
          delivery: { kind: "shipping", label: "First class", address: { line1: "4 River St" } },
        },
      });
      expect(events).toMatchObject([
        {
          payload: {
            checkout: {
              id: checkoutId,
              recipientId: "kim",
              contact: { email: "kim@walks.example" },
              order: { number: 1, contact: { email: "kim@walks.example" } },
              resources: ["harbour-loop", "beach"],
              items: [
                { variantId: "map", quantity: 2 },
                { variantId: "audio", quantity: 1 },
                { variantId: "beach", quantity: 1 },
              ],
            },
          },
        },
      ]);
      const inventory = yield* commerce.staff.overview();
      expect(inventory.stock).toMatchObject([{ onHand: 3, held: 0 }]);
      expect(inventory.giftCards).toMatchObject([{ balance: 0, held: 0 }]);
      expect(yield* later.confirm(claim)).toMatchObject({
        checkoutId,
        status: "paid",
        fulfilment: "fulfilled",
      });
    }),
);

it.effect("a fully funded basket settles once after confirmation without a merchant session", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const claim = yield* basket(site, 3000);
    const confirmed = yield* checkout.confirm(claim);
    if (confirmed.status !== "paid") throw new Error(confirmed.status);
    const { checkoutId } = confirmed;
    expect(yield* checkout.confirm(claim)).toEqual(confirmed);
    yield* checkout.drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      amount: 0,
      terms: { giftCard: 2520 },
      status: "placed",
    });
    expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop", "beach"]));
    const inventory = yield* commerce.staff.overview();
    expect(inventory.stock).toMatchObject([{ held: 0, onHand: 3 }]);
    expect(inventory.giftCards).toMatchObject([{ held: 0, balance: 480 }]);
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("reversing a gift-only sale restores credit, access and goods without issuing cash", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, deploy, commerce, orders } = site;
    const claim = yield* basket(site, 3000);
    const confirmed = yield* checkout.confirm(claim);
    if (confirmed.status !== "paid") throw new Error(confirmed.status);
    const { checkoutId } = confirmed;
    yield* checkout.drain();
    const request = { checkoutId, idempotencyKey: "reverse", amount: 0 };
    expect(yield* checkout.refund(request)).toEqual({ status: "succeeded", refunded: 0 });
    const resumed = yield* deploy({ merchants: [new Merchant("replacement")] });
    yield* resumed.drain();
    expect(yield* resumed.refund(request)).toEqual({ status: "succeeded", refunded: 0 });
    expect(yield* resumed.refund({ ...request, idempotencyKey: "again" })).toEqual({
      status: "excess",
    });
    yield* resumed.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "cancelled",
      refunded: 0,
    });
    expect(yield* access.resources("kim")).toEqual(new Set());
    const inventory = yield* commerce.staff.overview();
    expect(inventory.stock).toMatchObject([{ onHand: 5 }]);
    expect(inventory.giftCards).toMatchObject([{ balance: 3000 }]);
    expect(merchant.issued.size).toBe(0);
  }),
);

it.effect("holds outlast an unreachable merchant and end at verified expiry", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { merchant, checkout, deploy, commerce } = site;
    const claim = yield* basket(site);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    const resumed = yield* deploy({ merchants: [new Merchant("replacement"), merchant] });
    merchant.unavailable = true;
    yield* TestClock.adjust("1 day");
    yield* resumed.drain();
    expect(yield* resumed.confirm(claim)).toEqual({ checkoutId, status: "pending" });
    const held = yield* commerce.staff.overview();
    expect(held.stock).toMatchObject([{ onHand: 5, held: 2 }]);
    expect(held.giftCards).toMatchObject([{ balance: 300, held: 300 }]);

    merchant.unavailable = false;
    merchant.close(checkoutId);
    yield* TestClock.adjust("1 hour");
    yield* resumed.drain();
    expect(yield* resumed.confirm(claim)).toEqual({ checkoutId, status: "expired" });
    const released = yield* commerce.staff.overview();
    expect(released.stock).toMatchObject([{ onHand: 5, held: 0 }]);
    expect(released.giftCards).toMatchObject([{ balance: 300, held: 0 }]);
  }),
);

it.effect(
  "a partial refund preserves a mixed sale and its final refund cancels the unshipped order once",
  () =>
    Effect.gen(function* () {
      const site = yield* shop();
      const { checkout, merchant, commerce, orders } = site;
      const claim = yield* basket(site);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      merchant.pay(checkoutId);
      yield* checkout.drain();
      yield* checkout.refund({ checkoutId, idempotencyKey: "partial", amount: 220 });
      yield* checkout.drain();
      expect(yield* orderFor(orders, checkoutId)).toMatchObject({
        status: "placed",
        refunded: 220,
      });
      expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop", "beach"]));
      const partial = yield* commerce.staff.overview();
      expect(partial.giftCards).toMatchObject([{ balance: 0 }]);
      expect(partial.stock).toMatchObject([{ onHand: 3 }]);

      const final = { checkoutId, idempotencyKey: "final", amount: 2000 };
      expect(yield* checkout.refund(final)).toEqual({ status: "succeeded", refunded: 2220 });
      yield* checkout.drain();
      yield* checkout.refund(final);
      yield* checkout.drain();
      expect(yield* orderFor(orders, checkoutId)).toMatchObject({
        status: "cancelled",
        refunded: 2220,
        stockReturn: null,
      });
      expect(yield* access.resources("kim")).toEqual(new Set());
      const reversed = yield* commerce.staff.overview();
      expect(reversed.stock).toMatchObject([{ onHand: 5 }]);
      expect(reversed.giftCards).toMatchObject([{ balance: 300 }]);
    }),
);

it.effect(
  "a refund after dispatch credits the gift card but only a physical return restores units",
  () =>
    Effect.gen(function* () {
      const site = yield* shop();
      const { checkout, merchant, commerce, orders } = site;
      const claim = yield* basket(site);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      merchant.pay(checkoutId);
      yield* checkout.drain();
      const { orderId, revision } = yield* orderFor(orders, checkoutId);
      const { update } = orders.staff;
      const packed = yield* update({ action: "pack", orderId, revision });
      if (packed.status !== "updated") throw new Error(packed.status);
      const sent = yield* update({ action: "dispatch", orderId, revision: packed.order.revision });
      if (sent.status !== "updated") throw new Error(sent.status);
      yield* checkout.refund({ checkoutId, idempotencyKey: "all", amount: 2220 });
      yield* checkout.drain();
      const returned = yield* commerce.staff.overview();
      expect(returned.stock).toMatchObject([{ onHand: 3 }]);
      expect(returned.giftCards).toMatchObject([{ balance: 300 }]);
      const order = yield* orderFor(orders, checkoutId);
      expect(order.status).toBe("dispatched");
      const delivery = yield* update({ action: "deliver", orderId, revision: order.revision });
      if (delivery.status !== "updated") throw new Error(delivery.status);
      const oneMap = {
        action: "return",
        orderId,
        revision: delivery.order.revision,
        lines: [{ variantId: "map", quantity: 1 }],
      } as const;
      yield* update(oneMap);
      yield* update(oneMap);
      yield* checkout.drain();
      expect((yield* commerce.staff.overview()).stock).toMatchObject([{ onHand: 4 }]);
      expect(yield* orderFor(orders, checkoutId)).toMatchObject({
        status: "partiallyReturned",
        stockReturn: null,
        returned: [{ variantId: "map", quantity: 1 }],
      });
    }),
);

it.effect(
  "an unsupported merchant leaves the basket available for the buyer to confirm later",
  () =>
    Effect.gen(function* () {
      class Unsupported extends RefundingMerchant {
        override readonly capabilities = [];
      }
      const site = yield* shop();
      const { checkout, deploy, commerce } = site;
      const claim = yield* basket(site);
      const unsupported = yield* deploy({ merchants: [new Unsupported("cash-only")] });
      expect(yield* checkout.recover(claim)).toBeNull();
      expect(yield* unsupported.confirm(claim)).toEqual({ status: "unsupported" });
      const available = yield* commerce.staff.overview();
      expect(available.stock).toMatchObject([{ available: 5, held: 0 }]);
      expect(available.giftCards).toMatchObject([{ available: 300, held: 0 }]);
      const open = yield* ready(checkout.confirm(claim));
      expect(yield* checkout.recover(claim)).toEqual(open);
    }),
);
