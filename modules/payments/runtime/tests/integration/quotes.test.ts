import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeCheckout, type CheckoutPaid } from "../../src/checkout.ts";
import { basket, orderFor } from "../basket.ts";
import { Merchant } from "../merchant.ts";
import { buyer, ready, storefront } from "../storefront.ts";

it.effect(
  "one accepted mixed quote keeps its prices, recipient and delivery through a release change",
  () =>
    Effect.gen(function* () {
      const { merchant, checkout, options } = yield* storefront({
        discounts: { audio: () => ({ label: "Club discount", percentOff: 25 }) },
      });
      const claim = yield* basket(checkout);
      expect(yield* checkout.confirm({ ...claim, buyer: "guest:other" })).toEqual({
        status: "blocked",
        reason: "missing",
      });
      expect(yield* checkout.confirm({ ...claim, recipientId: "other" })).toEqual({
        status: "blocked",
        reason: "changed",
      });
      const attempts = yield* Effect.all(
        [checkout.confirm(claim), makeCheckout(options).confirm(claim)],
        { concurrency: 2 },
      );
      const result = yield* ready(checkout.confirm(claim));
      const { checkoutId } = result;
      for (const attempt of attempts) expect(attempt).toMatchObject({ checkoutId });
      expect(merchant.sessions.size).toBe(1);
      expect(merchant.session(checkoutId).request).toMatchObject({ amount: 2000, currency: "GBP" });
      expect((yield* checkout.commerce.staff.overview()).stock).toMatchObject([
        { onHand: 5, held: 2 },
      ]);
      expect(yield* checkout.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();

      yield* TestClock.adjust("2 days");
      const events: CheckoutPaid[] = [];
      const later = makeCheckout({
        ...options,
        offers: {},
        discounts: {
          audio: () => {
            throw new Error("The old calculator has been withdrawn");
          },
        },
        provider: new Merchant("replacement"),
        previousProviders: [merchant],
        enqueuePaid: (event) =>
          Effect.sync(() => {
            events.push(event);
          }),
      });
      expect(yield* later.confirm(claim)).toEqual(result);
      merchant.pay(checkoutId);
      expect(yield* later.webhook(merchant.notice(checkoutId))).toBe(true);
      yield* Effect.all([later.drain(), later.drain()], { concurrency: 2 });
      yield* later.drain();
      expect(yield* later.access.read.resources("kim")).toEqual(new Set(["harbour-loop", "beach"]));
      expect(yield* later.access.read.resources("alex")).toEqual(new Set());
      const saved = yield* orderFor(later, checkoutId);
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
        { checkoutId, recipientId: claim.recipientId, resources: ["harbour-loop", "beach"] },
      ]);
      const inventory = yield* later.commerce.staff.overview();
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
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout, 3000);
    const confirmed = yield* checkout.confirm(claim);
    if (confirmed.status !== "paid") throw new Error(confirmed.status);
    const { checkoutId } = confirmed;
    expect(yield* checkout.confirm(claim)).toEqual(confirmed);
    yield* checkout.drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
    expect(yield* orderFor(checkout, checkoutId)).toMatchObject({
      amount: 0,
      terms: { giftCard: 2520 },
      status: "placed",
    });
    expect(yield* checkout.access.read.resources("kim")).toEqual(
      new Set(["harbour-loop", "beach"]),
    );
    const inventory = yield* checkout.commerce.staff.overview();
    expect(inventory.stock).toMatchObject([{ held: 0, onHand: 3 }]);
    expect(inventory.giftCards).toMatchObject([{ held: 0, balance: 480 }]);
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("reversing a gift-only sale restores credit, access and goods without issuing cash", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout, 3000);
    const confirmed = yield* checkout.confirm(claim);
    if (confirmed.status !== "paid") throw new Error(confirmed.status);
    const { checkoutId } = confirmed;
    yield* checkout.drain();
    const request = { checkoutId, idempotencyKey: "reverse", amount: 0 };
    expect(yield* checkout.refund(request)).toEqual({ status: "succeeded", refunded: 0 });
    const resumed = makeCheckout({ ...options, provider: new Merchant("replacement") });
    yield* resumed.drain();
    expect(yield* resumed.refund(request)).toEqual({ status: "succeeded", refunded: 0 });
    expect(yield* resumed.refund({ ...request, idempotencyKey: "again" })).toEqual({
      status: "excess",
    });
    yield* resumed.drain();
    expect(yield* orderFor(resumed, checkoutId)).toMatchObject({
      status: "cancelled",
      refunded: 0,
    });
    expect(yield* resumed.access.read.resources("kim")).toEqual(new Set());
    const inventory = yield* resumed.commerce.staff.overview();
    expect(inventory.stock).toMatchObject([{ onHand: 5 }]);
    expect(inventory.giftCards).toMatchObject([{ balance: 3000 }]);
    expect(merchant.issued.size).toBe(0);
  }),
);

it.effect(
  "a failed checkout start resumes with the saved merchant and holds until verified expiry",
  () =>
    Effect.gen(function* () {
      const { merchant, checkout, options } = yield* storefront();
      const claim = yield* basket(checkout);
      const interrupted = makeCheckout({
        ...options,
        attempts: {
          get: env.ATTEMPTS.get.bind(env.ATTEMPTS),
          put: async () => {
            throw new Error("The recovery bucket is unavailable");
          },
        },
      });
      const pending = yield* interrupted.confirm({ ...claim, presentation: "embedded" });
      if (pending.status !== "pending") throw new Error(pending.status);
      const { checkoutId } = pending;
      expect(merchant.sessions.size).toBe(0);

      yield* TestClock.adjust("1 hour");
      const replacement = new Merchant("replacement");
      const resumed = makeCheckout({
        ...options,
        provider: replacement,
        previousProviders: [merchant],
      });
      yield* resumed.drain();
      expect(merchant.session(checkoutId).request.presentation).toBe("embedded");
      expect(replacement.sessions.size).toBe(0);
      merchant.unavailable = true;
      yield* TestClock.adjust("1 day");
      yield* resumed.drain();
      expect(yield* resumed.confirm(claim)).toEqual(pending);
      const held = yield* resumed.commerce.staff.overview();
      expect(held.stock).toMatchObject([{ onHand: 5, held: 2 }]);
      expect(held.giftCards).toMatchObject([{ balance: 300, held: 300 }]);

      merchant.unavailable = false;
      const session = merchant.session(checkoutId);
      session.current = { ...session.current, status: "expired" };
      yield* TestClock.adjust("1 minute");
      yield* resumed.drain();
      expect(yield* resumed.confirm(claim)).toEqual({ checkoutId, status: "expired" });
      const released = yield* resumed.commerce.staff.overview();
      expect(released.stock).toMatchObject([{ onHand: 5, held: 0 }]);
      expect(released.giftCards).toMatchObject([{ balance: 300, held: 0 }]);
      expect(yield* resumed.commerce.accepted(claim)).toBeNull();
      expect(merchant.sessions.size).toBe(1);
    }),
);

it.effect(
  "a partial refund preserves a mixed sale and its final refund cancels the unshipped order once",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      merchant.pay(checkoutId);
      yield* checkout.drain();
      yield* checkout.refund({ checkoutId, idempotencyKey: "partial", amount: 220 });
      yield* checkout.drain();
      expect(yield* orderFor(checkout, checkoutId)).toMatchObject({
        status: "placed",
        refunded: 220,
      });
      expect(yield* checkout.access.read.resources("kim")).toEqual(
        new Set(["harbour-loop", "beach"]),
      );
      const partial = yield* checkout.commerce.staff.overview();
      expect(partial.giftCards).toMatchObject([{ balance: 0 }]);
      expect(partial.stock).toMatchObject([{ onHand: 3 }]);

      const final = { checkoutId, idempotencyKey: "final", amount: 2000 };
      expect(yield* checkout.refund(final)).toEqual({ status: "succeeded", refunded: 2220 });
      yield* checkout.drain();
      yield* checkout.refund(final);
      yield* checkout.drain();
      expect(yield* orderFor(checkout, checkoutId)).toMatchObject({
        status: "cancelled",
        refunded: 2220,
        stockPending: false,
      });
      expect(yield* checkout.access.read.resources("kim")).toEqual(new Set());
      const reversed = yield* checkout.commerce.staff.overview();
      expect(reversed.stock).toMatchObject([{ onHand: 5 }]);
      expect(reversed.giftCards).toMatchObject([{ balance: 300 }]);
    }),
);

it.effect(
  "a refund after dispatch credits the gift card but only a physical return restores units",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      merchant.pay(checkoutId);
      yield* checkout.drain();
      const { orderId, revision } = yield* orderFor(checkout, checkoutId);
      const { update } = checkout.orders.staff;
      const packed = yield* update({ action: "pack", orderId, revision });
      if (packed.status !== "updated") throw new Error(packed.status);
      const sent = yield* update({ action: "dispatch", orderId, revision: packed.order.revision });
      if (sent.status !== "updated") throw new Error(sent.status);
      yield* checkout.refund({ checkoutId, idempotencyKey: "all", amount: 2220 });
      yield* checkout.drain();
      const returned = yield* checkout.commerce.staff.overview();
      expect(returned.stock).toMatchObject([{ onHand: 3 }]);
      expect(returned.giftCards).toMatchObject([{ balance: 300 }]);
      const order = yield* orderFor(checkout, checkoutId);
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
      expect((yield* checkout.commerce.staff.overview()).stock).toMatchObject([{ onHand: 4 }]);
      expect(yield* orderFor(checkout, checkoutId)).toMatchObject({
        status: "partiallyReturned",
        stockPending: false,
        returned: [{ variantId: "map", quantity: 1 }],
      });
    }),
);

it.effect("a stale expiry at creation cannot release a still-payable basket", () =>
  Effect.gen(function* () {
    class StaleMerchant extends Merchant {
      override async start(request: Parameters<Merchant["start"]>[0]) {
        return { ...(await super.start(request)), status: "expired" } as const;
      }
    }
    const { options } = yield* storefront();
    const provider = new StaleMerchant();
    const checkout = makeCheckout({ ...options, provider });
    const claim = yield* basket(checkout);
    const uncertain = yield* checkout.confirm(claim);
    expect(uncertain.status).toBe("pending");
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    expect((yield* checkout.commerce.staff.overview()).stock).toMatchObject([{ held: 2 }]);
    const session = provider.session(checkoutId);
    session.current = { ...session.current, status: "expired" };
    expect(yield* checkout.webhook(provider.notice(checkoutId))).toBe(true);
    yield* checkout.drain();
    const released = yield* checkout.commerce.staff.overview();
    expect(released.stock).toMatchObject([{ held: 0, onHand: 5 }]);
    expect(released.giftCards).toMatchObject([{ held: 0, balance: 300 }]);
  }),
);

it.effect(
  "an unsupported merchant leaves the basket available for the buyer to confirm later",
  () =>
    Effect.gen(function* () {
      class Unsupported extends Merchant {
        override readonly capabilities = [];
      }
      const { checkout, options } = yield* storefront();
      const claim = yield* basket(checkout);
      const unsupported = makeCheckout({ ...options, provider: new Unsupported() });
      expect(yield* checkout.recover(claim)).toBeNull();
      expect(yield* unsupported.confirm(claim)).toEqual({ status: "unsupported" });
      expect(yield* checkout.commerce.accepted(claim)).toBeNull();
      const available = yield* checkout.commerce.staff.overview();
      expect(available.stock).toMatchObject([{ available: 5, held: 0 }]);
      expect(available.giftCards).toMatchObject([{ available: 300, held: 0 }]);
      const open = yield* ready(checkout.confirm(claim));
      expect(yield* checkout.recover(claim)).toEqual(open);
    }),
);

it.effect(
  "a previously accepted hold resumes with its original terms after the quote deadline",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant, options } = yield* storefront();
      const claim = yield* basket(checkout);
      expect((yield* checkout.commerce.accept(claim)).status).toBe("accepted");
      yield* TestClock.adjust("1 day");
      const resumed = makeCheckout(options);
      const original = yield* ready(resumed.confirm(claim));
      expect(yield* resumed.confirm(claim)).toEqual(original);
      expect(yield* resumed.confirm({ ...claim, recipientId: claim.customerId })).toEqual({
        status: "conflict",
      });
      expect(yield* resumed.confirm({ ...claim, customerId: claim.recipientId })).toEqual({
        status: "conflict",
      });
      expect(merchant.sessions.size).toBe(1);
      merchant.pay(original.checkoutId);
      yield* resumed.drain();
      expect(yield* resumed.access.read.resources("kim")).toEqual(
        new Set(["harbour-loop", "beach"]),
      );
      expect(yield* resumed.access.read.resources("alex")).toEqual(new Set());
    }),
);

it.effect("a settled sale without matching payment evidence cannot open another session", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    expect((yield* checkout.commerce.accept(claim)).status).toBe("accepted");
    expect(
      yield* checkout.commerce.settle({
        ...claim,
        checkoutId: "previous-checkout",
        amount: 2220,
        currency: "GBP",
      }),
    ).toMatchObject({ id: claim.quoteId });
    expect(yield* checkout.confirm(claim)).toEqual({ status: "blocked", reason: "unavailable" });
    expect(merchant.sessions.size).toBe(0);
  }),
);
