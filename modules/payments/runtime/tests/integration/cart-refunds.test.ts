import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeCheckout } from "../../src/checkout.ts";
import { basket, orderFor } from "../basket.ts";
import { backup, buyer, ready, storefront } from "../storefront.ts";

it.effect("a lost confirmation still fulfils one gift-only order under the same checkout", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout, 3000);
    const restored = yield* backup(options);
    const paid = yield* checkout.confirm(claim);
    if (paid.status !== "paid") throw new Error(paid.status);
    const { checkoutId } = paid;
    expect(yield* restored.confirm(claim)).toEqual(paid);
    expect(yield* restored.inspectCart(claim)).toBe("held");
    expect(yield* restored.commerce.staff.overview()).toMatchObject({
      stock: [{ onHand: 5, held: 2 }],
      giftCards: [{ balance: 3000, held: 2520 }],
    });
    yield* restored.drain();
    expect(yield* restored.recover(claim)).toEqual({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
      refunded: 0,
    });
    yield* restored.drain();
    expect(yield* orderFor(restored, checkoutId)).toMatchObject({
      status: "placed",
      amount: 0,
      refunds: [],
    });
    expect(yield* restored.access.read.has("kim", "harbour-loop")).toBe(true);
    expect(yield* restored.commerce.staff.overview()).toMatchObject({
      stock: [{ onHand: 3, held: 0 }],
      giftCards: [{ balance: 480, held: 0 }],
    });
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("a gift-only reversal survives losing the checkout and all of its holds", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout, 3000);
    const restored = yield* backup(options);
    const paid = yield* checkout.confirm(claim);
    if (paid.status !== "paid") throw new Error(paid.status);
    const { checkoutId } = paid;
    yield* checkout.drain();
    const reversal = { checkoutId, idempotencyKey: "reverse", amount: 0 };
    expect(yield* checkout.refund(reversal)).toEqual({ status: "succeeded", refunded: 0 });
    yield* checkout.drain();

    expect(yield* restored.status({ buyer, checkoutId })).toMatchObject({
      checkoutId,
      status: "paid",
    });
    yield* restored.drain();
    const order = yield* orderFor(restored, checkoutId);
    expect(order).toMatchObject({
      status: "cancelled",
      refunds: [{ refunded: 0 }],
      stockPending: false,
    });
    expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
    expect(yield* restored.refund(reversal)).toEqual({ status: "succeeded", refunded: 0 });
    expect(yield* restored.refund({ ...reversal, idempotencyKey: "again" })).toEqual({
      status: "excess",
    });
    yield* restored.drain();
    const { staff } = restored.commerce;
    expect(yield* staff.giftChanges({ giftCardId: "card" })).toMatchObject([
      { kind: "refund", delta: 2520 },
      { kind: "sale", delta: -2520 },
      { kind: "hold", heldDelta: 2520 },
      { kind: "issue", delta: 3000 },
    ]);
    expect(yield* staff.overview()).toMatchObject({
      stock: [{ onHand: 5, held: 0 }],
      giftCards: [{ balance: 3000, held: 0 }],
    });
    expect(merchant.sessions.size).toBe(0);
    expect(merchant.issued.size).toBe(0);
  }),
);

it.effect(
  "a failed reversal write keeps its key reserved and retries without a merchant refund",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant, options } = yield* storefront();
      const claim = yield* basket(checkout, 3000);
      const paid = yield* checkout.confirm(claim);
      if (paid.status !== "paid") throw new Error(paid.status);
      const { checkoutId } = paid;
      yield* checkout.drain();
      const interrupted = makeCheckout({
        ...options,
        attempts: {
          get: env.ATTEMPTS.get.bind(env.ATTEMPTS),
          put: async () => {
            throw new Error("Writes paused");
          },
        },
      });
      const reversal = { checkoutId, idempotencyKey: "reverse", amount: 0 };
      expect(yield* interrupted.refund(reversal)).toEqual({ status: "pending", refunded: 0 });
      expect(yield* checkout.refund({ ...reversal, idempotencyKey: "another" })).toEqual({
        status: "excess",
      });
      yield* interrupted.drain();
      expect(yield* checkout.access.read.has("kim", "harbour-loop")).toBe(true);
      yield* TestClock.adjust("1 minute");
      yield* checkout.drain();
      expect(yield* checkout.refund(reversal)).toEqual({ status: "succeeded", refunded: 0 });
      expect(yield* checkout.access.read.has("kim", "harbour-loop")).toBe(false);
      expect(yield* orderFor(checkout, checkoutId)).toMatchObject({
        status: "cancelled",
        refunds: [{ refunded: 0 }],
      });
      expect(merchant.issued.size).toBe(0);
    }),
);

it.effect(
  "a paid backup recovers a later reversal even though the cash refund total stays zero",
  () =>
    Effect.gen(function* () {
      const { checkout, options } = yield* storefront();
      const claim = yield* basket(checkout, 3000);
      const paid = yield* checkout.confirm(claim);
      if (paid.status !== "paid") throw new Error(paid.status);
      const { checkoutId } = paid;
      yield* checkout.drain();
      const restored = yield* backup(options);
      yield* checkout.refund({ checkoutId, idempotencyKey: "reverse", amount: 0 });
      yield* checkout.drain();
      yield* restored.recover(claim);
      yield* restored.drain();
      expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
      expect(yield* orderFor(restored, checkoutId)).toMatchObject({
        status: "cancelled",
        refunds: [{ refunded: 0 }],
      });
      expect(yield* restored.commerce.staff.overview()).toMatchObject({
        stock: [{ held: 0, onHand: 5 }],
        giftCards: [{ held: 0, balance: 3000 }],
      });
    }),
);

it.effect(
  "a mixed cart replays verified partial and final refunds without spending either balance twice",
  () =>
    Effect.gen(function* () {
      const { checkout, options, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const restored = yield* backup(options);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      merchant.pay(checkoutId);
      yield* checkout.drain();
      const partial = { checkoutId, idempotencyKey: "partial", amount: 220 };
      const final = { checkoutId, idempotencyKey: "remaining", amount: 2000 };
      yield* checkout.refund(partial);
      yield* checkout.drain();
      yield* checkout.refund(final);
      yield* checkout.drain();
      expect(yield* restored.recover(claim)).toMatchObject({ status: "paid", refunded: 2220 });
      yield* Effect.all([restored.drain(), restored.drain()], { concurrency: 2 });
      yield* TestClock.adjust("1 minute");
      yield* restored.drain();
      expect(yield* restored.refund(partial)).toEqual({ status: "succeeded", refunded: 2220 });
      expect(yield* restored.refund(final)).toEqual({ status: "succeeded", refunded: 2220 });
      expect(yield* restored.refund({ ...final, idempotencyKey: "another" })).toEqual({
        status: "excess",
      });
      expect(yield* orderFor(restored, checkoutId)).toMatchObject({
        status: "cancelled",
        refunded: 2220,
        stockPending: false,
      });
      expect(yield* restored.access.read.resources("kim")).toEqual(new Set());
      const { staff } = restored.commerce;
      expect(yield* staff.stockChanges({ variantId: "map" })).toMatchObject([
        { kind: "refund", delta: 2 },
        { kind: "sale", delta: -2 },
        { kind: "hold", heldDelta: 2 },
        { kind: "adjustment", delta: 5 },
      ]);
      expect(yield* staff.giftChanges({ giftCardId: "card" })).toMatchObject([
        { kind: "refund", delta: 300 },
        { kind: "sale", delta: -300 },
        { kind: "hold", heldDelta: 300 },
        { kind: "issue", delta: 300 },
      ]);
      expect(merchant.sessions.size).toBe(1);
      expect(merchant.issued.size).toBe(2);
    }),
);
