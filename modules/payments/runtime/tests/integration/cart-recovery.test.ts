import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeCheckout, type CheckoutPaid } from "../../src/checkout.ts";
import { basket, giftCardCode, mixedCart, orderFor, stockShop } from "../basket.ts";
import { Merchant } from "../merchant.ts";
import { backup, buyer, ready, storefront } from "../storefront.ts";

it.effect("gift credit cannot settle until the accepted cart survives outside D1", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout, 3000);
    const interrupted = makeCheckout({
      ...options,
      attempts: {
        get: env.ATTEMPTS.get.bind(env.ATTEMPTS),
        put: async () => {
          throw new Error("Writes paused");
        },
      },
    });
    const pending = yield* interrupted.confirm(claim);
    if (pending.status !== "pending") throw new Error(pending.status);
    const { checkoutId } = pending;
    yield* interrupted.drain();
    expect(yield* interrupted.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    expect(yield* interrupted.access.read.resources("kim")).toEqual(new Set());
    expect(yield* interrupted.commerce.staff.overview()).toMatchObject({
      stock: [{ held: 2, onHand: 5 }],
      giftCards: [{ held: 2520, balance: 3000 }],
    });
    yield* TestClock.adjust("1 minute");
    yield* checkout.drain();
    expect(yield* checkout.recover(claim)).toMatchObject({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
    });
    expect(yield* orderFor(checkout, checkoutId)).toMatchObject({ amount: 0, status: "placed" });
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("a second tab cannot claim the same cart through another quote after a rewind", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout);
    const { customerId, recipientId } = claim;
    const other = yield* checkout.commerce.site.prepare({
      buyer,
      cartId: "walks",
      customerId,
      recipientId,
    });
    if (other.status !== "ready") throw new Error(other.status);
    const restored = yield* backup(options);
    const original = yield* checkout.confirm(claim);
    expect(original.status).toBe("ready");
    expect(yield* restored.confirm({ ...claim, quoteId: other.quote.id })).toEqual({
      status: "blocked",
      reason: "conflict",
    });
    expect(yield* restored.commerce.accepted({ buyer, quoteId: other.quote.id })).toBeNull();
    expect(yield* restored.recover(claim)).toEqual(original);
    expect(merchant.sessions.size).toBe(1);
  }),
);
it.effect("a lost start reply restores the accepted holds after the quote expires", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout);
    const restored = yield* backup(options);
    merchant.loseReply = true;
    const pending = yield* checkout.confirm(claim);
    if (pending.status !== "pending") throw new Error(pending.status);
    const { checkoutId } = pending;
    yield* TestClock.adjust("1 day");
    expect(yield* restored.recover({ ...claim, buyer: "guest:other" })).toBeNull();
    expect(yield* restored.commerce.accepted(claim)).toBeNull();
    expect(yield* restored.recover(claim)).toMatchObject({ checkoutId, status: "ready" });
    expect(yield* restored.commerce.staff.overview()).toMatchObject({
      stock: [{ held: 2, onHand: 5 }],
      giftCards: [{ held: 300, balance: 300 }],
    });
    merchant.pay(checkoutId);
    yield* restored.drain();
    expect(yield* orderFor(restored, checkoutId)).toMatchObject({ amount: 2220, status: "placed" });
    expect(merchant.sessions.size).toBe(1);
  }),
);

it.effect("a guest keeps the original private order ID after losing the entire cart", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    yield* stockShop(checkout);
    const restored = yield* backup(options);
    const cart = { buyer, cartId: "guest-map" };
    const { site } = checkout.commerce;
    yield* site.saveCart({
      ...cart,
      revision: null,
      idempotencyKey: "map",
      market: "uk",
      currency: "GBP",
      lines: [{ variantId: "map", quantity: 1 }],
      delivery: {
        methodId: "post",
        address: {
          name: "Lin",
          line1: "5 Main St",
          city: "London",
          postalCode: "E1 2AB",
          country: "GB",
        },
      },
    });
    const result = yield* site.prepare(cart);
    if (result.status !== "ready") throw new Error(result.status);
    const key = { buyer, quoteId: result.quote.id };
    const { checkoutId } = yield* ready(checkout.confirm(key));
    merchant.pay(checkoutId);
    yield* checkout.drain();
    const original = yield* orderFor(checkout, checkoutId);

    expect(yield* restored.inspectCart(key)).toBe("available");
    expect(yield* restored.status({ checkoutId, buyer: "guest:other" })).toBeNull();
    expect(yield* restored.commerce.site.cart(cart)).toBeNull();
    expect(yield* restored.status({ checkoutId, buyer })).toMatchObject({ status: "paid" });
    yield* restored.drain();
    expect(yield* restored.confirm(key)).toMatchObject({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
    });
    yield* restored.drain();
    expect(yield* restored.orders.site.byCheckout({ checkoutId }, "guest:other")).toBeNull();
    expect(yield* orderFor(restored, checkoutId)).toMatchObject({
      orderId: original.orderId,
      amount: 650,
      terms: {
        reference: key.quoteId,
        delivery: { kind: "shipping", address: { line1: "5 Main St" } },
      },
    });
    expect(yield* restored.commerce.site.cart(cart)).toMatchObject({
      acceptedQuoteId: key.quoteId,
      hasGiftCard: false,
    });
    expect(yield* restored.commerce.staff.stockChanges({ variantId: "map" })).toMatchObject([
      { kind: "sale", delta: -1 },
      { kind: "hold", heldDelta: 1 },
      { kind: "adjustment", delta: 5 },
    ]);
  }),
);

it.effect(
  "a late notice restores the accepted mixed cart without rerunning pricing or switching recipients",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant, options } = yield* storefront({
        discounts: { audio: () => ({ label: "Club discount", percentOff: 25 }) },
      });
      yield* stockShop(checkout);
      yield* checkout.customers.resolve("kim");
      yield* checkout.customers.resolve("alex");
      const next = new Merchant("replacement");
      const delivered: CheckoutPaid[] = [];
      const restored = yield* backup({
        ...options,
        offers: {},
        provider: next,
        previousProviders: [merchant],
        discounts: {
          audio: () => {
            throw new Error("Pricing hook retired");
          },
        },
        enqueuePaid: (event) =>
          Effect.sync(() => {
            delivered.push(event);
          }),
      });
      const { staff } = checkout.commerce;
      const price = (yield* staff.overview()).prices.find((item) => item.variantId === "map");
      if (!price) throw new Error("Missing map price");
      expect(
        (yield* staff.savePrice({ ...price, idempotencyKey: "reprint", amount: 700 })).status,
      ).toBe("saved");
      const claim = yield* mixedCart(checkout, "user:alex");
      const open = yield* ready(checkout.confirm(claim));
      const { checkoutId } = open;
      yield* TestClock.adjust("2 days");
      merchant.pay(checkoutId);
      expect(
        yield* restored.webhook(next.notice(checkoutId, merchant.session(checkoutId).current.id)),
      ).toBe(false);
      expect(yield* restored.inspectCart({ ...claim, buyer: "user:kim" })).toBeNull();
      expect(yield* restored.commerce.accepted(claim)).toBeNull();
      const notice = merchant.notice(checkoutId);
      expect(yield* restored.webhook(notice)).toBe(true);
      yield* Effect.all([restored.drain(), restored.drain()], { concurrency: 2 });
      expect(yield* restored.webhook(notice)).toBe(true);
      yield* restored.drain();
      expect(yield* restored.recover(claim)).toEqual({
        checkoutId,
        status: "paid",
        fulfilment: "fulfilled",
        refunded: 0,
      });
      expect(yield* restored.inspectCart(claim)).toBe("paid");
      expect(yield* restored.access.read.resources("kim")).toEqual(
        new Set(["harbour-loop", "beach"]),
      );
      expect(yield* restored.access.read.resources("alex")).toEqual(new Set());
      expect(yield* restored.orders.site.byCheckout({ checkoutId }, claim.buyer)).toMatchObject({
        status: "placed",
        amount: 2440,
        terms: {
          reference: claim.quoteId,
          subtotal: 2600,
          discount: 200,
          tax: 240,
          shipping: 100,
          giftCard: 300,
          lines: [
            { variantId: "map", quantity: 2, unitPrice: 700 },
            { variantId: "audio", discountLabel: "Club discount" },
            { variantId: "beach" },
          ],
          delivery: { kind: "shipping", label: "First class", address: { line1: "4 River St" } },
        },
      });
      expect(yield* restored.commerce.staff.overview()).toMatchObject({
        stock: [{ held: 0, onHand: 3 }],
        giftCards: [{ held: 0, balance: 0 }],
      });
      expect(delivered).toMatchObject([
        { checkoutId, recipientId: claim.recipientId, amount: 2440 },
      ]);
      expect(next.sessions.size).toBe(0);
      expect(merchant.sessions.size).toBe(1);
      const objects = yield* Effect.promise(() => env.ATTEMPTS.list());
      for (const { key } of objects.objects) {
        const value = yield* Effect.promise(async () => (await env.ATTEMPTS.get(key))?.text());
        expect(value).not.toContain(giftCardCode);
        if (open.action.kind === "hosted") expect(value).not.toContain(open.action.url);
      }
    }),
);

it.effect("a shortfall keeps a charge paid without taking other units, credit or grants", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout);
    const restored = yield* backup(options);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    const { staff } = restored.commerce;
    const [stock] = (yield* staff.overview()).stock;
    if (!stock) throw new Error("Missing stock");
    const depleted = yield* staff.adjustStock({
      variantId: "map",
      revision: stock.revision,
      idempotencyKey: "damage",
      delta: -4,
      reason: "Water damage",
    });
    if (depleted.status !== "saved") throw new Error(depleted.status);
    expect(yield* restored.recover(claim)).toEqual({ status: "pending", checkoutId });
    expect(yield* restored.inspectCart(claim)).toBe("stock");
    merchant.pay(checkoutId);
    expect(yield* restored.webhook(merchant.notice(checkoutId))).toBe(true);
    yield* restored.drain();
    expect(yield* restored.recover(claim)).toEqual({
      checkoutId,
      status: "paid",
      fulfilment: "pending",
      refunded: 0,
    });
    expect(yield* restored.commerce.accepted(claim)).toBeNull();
    expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
    expect(yield* restored.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    expect(yield* staff.overview()).toMatchObject({
      stock: [{ held: 0, onHand: 1 }],
      giftCards: [{ held: 0, balance: 300 }],
    });
    expect(
      (yield* staff.adjustStock({
        variantId: "map",
        revision: depleted.revision,
        idempotencyKey: "delivery",
        delta: 3,
        reason: "New delivery",
      })).status,
    ).toBe("saved");
    yield* TestClock.adjust("1 minute");
    yield* restored.drain();
    yield* restored.drain();
    expect(yield* restored.inspectCart(claim)).toBe("paid");
    expect(yield* staff.overview()).toMatchObject({
      stock: [{ held: 0, onHand: 2 }],
      giftCards: [{ held: 0, balance: 0 }],
    });
    expect(yield* restored.access.read.has("kim", "harbour-loop")).toBe(true);
    expect(merchant.sessions.size).toBe(1);
  }),
);

it.effect("recovery never substitutes another card with the same ID and balance", () =>
  Effect.gen(function* () {
    const { checkout, options, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    const restored = yield* backup(options);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* Effect.promise(() =>
      env.RESTORED.prepare("UPDATE commerce_gift_cards SET code_hash=? WHERE id='card'")
        .bind("b".repeat(64))
        .run(),
    );
    merchant.pay(checkoutId);
    expect(yield* restored.webhook(merchant.notice(checkoutId))).toBe(true);
    yield* restored.drain();
    expect(yield* restored.inspectCart(claim)).toBe("giftCard");
    expect(yield* restored.commerce.staff.overview()).toMatchObject({
      stock: [{ held: 0, onHand: 5 }],
      giftCards: [{ held: 0, balance: 300 }],
    });
    expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
  }),
);

it.effect(
  "a recipient ID that now belongs to another user cannot receive a recovered purchase",
  () =>
    Effect.gen(function* () {
      const { checkout, options, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const restored = yield* backup(options);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      yield* Effect.promise(() =>
        env.RESTORED.prepare("UPDATE customers SET user_id='lee' WHERE id=?")
          .bind(claim.recipientId)
          .run(),
      );
      merchant.pay(checkoutId);
      expect(yield* restored.recover(claim)).toMatchObject({ status: "paid" });
      yield* restored.drain();
      expect(yield* restored.inspectCart(claim)).toBe("recipient");
      expect(yield* restored.access.read.resources("lee")).toEqual(new Set());
      expect(yield* restored.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
      expect(yield* restored.commerce.accepted(claim)).toBeNull();
    }),
);

it.effect(
  "a different fulfilment rule for the same stock ID needs review before restoring holds",
  () =>
    Effect.gen(function* () {
      const { checkout, options, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const restored = yield* backup(options);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      const { staff } = restored.commerce;
      const variant = (yield* staff.overview()).variants.find((item) => item.id === "map");
      if (!variant) throw new Error("Missing map");
      expect(
        (yield* staff.saveVariant({
          ...variant,
          idempotencyKey: "digital",
          fulfilment: { kind: "access", resource: "digital-map" },
        })).status,
      ).toBe("saved");
      merchant.pay(checkoutId);
      expect(yield* restored.recover(claim)).toMatchObject({ status: "paid" });
      yield* restored.drain();
      expect(yield* restored.inspectCart(claim)).toBe("fulfilment");
      expect(yield* restored.commerce.accepted(claim)).toBeNull();
      expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
      expect(yield* staff.overview()).toMatchObject({
        stock: [{ held: 0, onHand: 5 }],
        giftCards: [{ held: 0, balance: 300 }],
      });
    }),
);

it.effect("a refund cannot settle a different quote with the same charge and recipient", () =>
  Effect.gen(function* () {
    const { checkout, options, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    const restored = yield* backup(options);
    merchant.pay(checkoutId);
    yield* checkout.drain();
    expect(yield* checkout.refund({ checkoutId, amount: 2220, idempotencyKey: "cancel" })).toEqual({
      status: "succeeded",
      refunded: 2220,
    });
    yield* Effect.promise(() =>
      env.RESTORED.prepare(
        "UPDATE commerce_quotes SET terms=json_set(terms,'$.lines[1].fulfilment.resource','wrong') WHERE id=?",
      )
        .bind(claim.quoteId)
        .run(),
    );
    expect(yield* restored.recover(claim)).toMatchObject({ status: "paid", refunded: 2220 });
    yield* restored.drain();
    expect(yield* restored.inspectCart(claim)).toBe("quote");
    expect(yield* restored.commerce.staff.overview()).toMatchObject({
      stock: [{ held: 2, onHand: 5 }],
      giftCards: [{ held: 300, balance: 300 }],
    });
    expect(yield* restored.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
    expect(merchant.issued.size).toBe(1);
  }),
);

it.effect(
  "incomplete independent evidence keeps the session private and the paid work pending",
  () =>
    Effect.gen(function* () {
      const { checkout, options, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const restored = yield* backup(options);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      const { objects } = yield* Effect.promise(() =>
        env.ATTEMPTS.list({ prefix: "payments/carts/" }),
      );
      const [cart] = objects;
      if (!cart) throw new Error("Missing cart evidence");
      yield* Effect.promise(() => env.ATTEMPTS.put(cart.key, "{}"));
      expect(yield* restored.recover(claim)).toEqual({ checkoutId, status: "pending" });
      merchant.pay(checkoutId);
      expect(yield* restored.webhook(merchant.notice(checkoutId))).toBe(true);
      yield* restored.drain();
      expect(yield* restored.inspectCart(claim)).toBe("evidence");
      expect(yield* restored.recover(claim)).toMatchObject({
        status: "paid",
        fulfilment: "pending",
      });
      expect(yield* restored.commerce.accepted(claim)).toBeNull();
      expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
      expect(merchant.sessions.size).toBe(1);
    }),
);

it.effect(
  "a surviving stock movement without its purchase cannot be counted as a second hold",
  () =>
    Effect.gen(function* () {
      const { checkout, options, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      const restored = yield* backup(options);
      yield* Effect.promise(() =>
        env.RESTORED.prepare("DELETE FROM commerce_purchases WHERE quote_id=?")
          .bind(claim.quoteId)
          .run(),
      );
      merchant.pay(checkoutId);
      expect(yield* restored.recover(claim)).toMatchObject({ status: "paid" });
      yield* restored.drain();
      expect(yield* restored.inspectCart(claim)).toBe("movements");
      expect(yield* restored.commerce.staff.overview()).toMatchObject({
        stock: [{ held: 2, onHand: 5 }],
        giftCards: [{ held: 300, balance: 300 }],
      });
      expect(yield* restored.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    }),
);

it.effect(
  "a sale with missing stock history pauses its later refund before any credit changes",
  () =>
    Effect.gen(function* () {
      const { checkout, options, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      merchant.pay(checkoutId);
      yield* checkout.drain();
      const restored = yield* backup(options);
      yield* Effect.promise(() =>
        env.RESTORED.prepare("DELETE FROM commerce_stock_changes WHERE quote_id=? AND kind='sale'")
          .bind(claim.quoteId)
          .run(),
      );
      yield* checkout.refund({ checkoutId, amount: 2220, idempotencyKey: "reverse" });
      expect(yield* restored.recover(claim)).toMatchObject({ status: "paid", refunded: 2220 });
      yield* restored.drain();
      expect(yield* restored.inspectCart(claim)).toBe("movements");
      expect(yield* restored.commerce.staff.overview()).toMatchObject({
        stock: [{ held: 0, onHand: 3 }],
        giftCards: [{ held: 0, balance: 0 }],
      });
      expect(yield* orderFor(restored, checkoutId)).toMatchObject({
        status: "placed",
        stockPending: false,
      });
    }),
);

it.effect(
  "two paid carts cannot consume the same gift balance while a later top-up is missing",
  () =>
    Effect.gen(function* () {
      const { checkout, options, merchant } = yield* storefront();
      const first = yield* basket(checkout);
      const restored = yield* backup(options);
      const one = yield* ready(checkout.confirm(first));
      const [held] = (yield* checkout.commerce.staff.overview()).giftCards;
      if (!held) throw new Error("Missing card");
      const topUp = {
        giftCardId: "card",
        idempotencyKey: "top-up",
        active: true,
        reason: "Birthday gift",
        delta: 300,
      };
      expect(
        (yield* checkout.commerce.staff.adjustGiftCard({ ...topUp, revision: held.revision }))
          .status,
      ).toBe("saved");
      const second = yield* mixedCart(checkout, "guest:order-22");
      const two = yield* ready(checkout.confirm(second));
      for (const { checkoutId } of [one, two]) {
        merchant.pay(checkoutId);
        expect(yield* restored.webhook(merchant.notice(checkoutId))).toBe(true);
      }
      yield* Effect.all([restored.drain(), restored.drain()], { concurrency: 2 });
      const states = [yield* restored.inspectCart(first), yield* restored.inspectCart(second)];
      expect(new Set(states)).toEqual(new Set(["giftCard", "paid"]));
      const { staff } = restored.commerce;
      const saved = yield* staff.overview();
      expect(saved).toMatchObject({
        stock: [{ held: 0, onHand: 3 }],
        giftCards: [{ held: 0, balance: 0 }],
      });
      expect((yield* restored.orders.staff.list()).items).toHaveLength(1);
      const [card] = saved.giftCards;
      if (!card) throw new Error("Missing card");
      expect((yield* staff.adjustGiftCard({ ...topUp, revision: card.revision })).status).toBe(
        "saved",
      );
      yield* TestClock.adjust("1 minute");
      yield* restored.drain();
      expect(yield* staff.overview()).toMatchObject({
        stock: [{ held: 0, onHand: 1 }],
        giftCards: [{ held: 0, balance: 0 }],
      });
      expect((yield* restored.orders.staff.list()).items).toHaveLength(2);
      expect(merchant.sessions.size).toBe(2);
    }),
);

it.effect("inspection reports an indexed attempt missing from R2 without claiming the cart", () =>
  Effect.gen(function* () {
    const { checkout, options, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    const restored = yield* backup(options);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* Effect.promise(() => env.ATTEMPTS.delete("payments/attempts/" + checkoutId));
    expect(yield* restored.inspectCart(claim)).toBe("evidence");
    expect(yield* restored.commerce.accepted(claim)).toBeNull();
    expect(merchant.sessions.size).toBe(1);
  }),
);
