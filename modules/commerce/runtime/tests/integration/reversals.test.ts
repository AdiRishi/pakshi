import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  audio,
  cart,
  commerce,
  gift,
  map,
  owner,
  ready,
  saved,
  setup,
  withAudio,
} from "../store.ts";

const purchase = Effect.fnUntraced(function* () {
  const shop = yield* setup();
  yield* withAudio(shop.staff);
  yield* saved(shop.staff.issueGiftCard(gift));
  yield* saved(
    shop.site.saveCart({
      ...cart,
      lines: [{ ...map, quantity: 3 }, audio],
      giftCardCode: gift.code,
    }),
  );
  const recipientId = "listener";
  const quote = yield* ready(shop.site.prepare({ ...owner, recipientId }));
  const claim = { buyer: owner.buyer, quoteId: quote.id };
  const result = yield* shop.accept({ ...claim, recipientId });
  if (result.status !== "accepted") throw new Error(result.status);
  const payment = { ...claim, checkoutId: "checkout", amount: 2000, currency: "GBP" };
  return { shop, payment, quoteId: quote.id };
});

it.effect("neither a quote nor a stock hold is a sale that staff can reverse", () =>
  Effect.gen(function* () {
    const { shop, quoteId, payment } = yield* purchase();
    const refund = { quoteId, idempotencyKey: "refund", amount: 300 };
    expect(
      yield* shop.restock({ quoteId, idempotencyKey: "return", lines: [map], reason: "return" }),
    ).toEqual({ status: "conflict" });
    expect(yield* shop.refundGift(refund)).toEqual({ status: "conflict" });
    expect(yield* shop.settle(payment)).toMatchObject({ id: quoteId });
    expect((yield* shop.refundGift(refund)).status).toBe("saved");
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ onHand: 2, held: 0 }]);
  }),
);

it.effect("a return and a refund share the sold quantity limit, even across retries", () =>
  Effect.gen(function* () {
    const { shop, quoteId, payment } = yield* purchase();
    yield* shop.settle(payment);
    const returned = {
      quoteId,
      idempotencyKey: "returned",
      lines: [map],
      reason: "return",
    } as const;
    expect(yield* shop.restock(returned)).toEqual({ status: "saved" });
    const reopened = commerce();
    expect(yield* reopened.restock(returned)).toEqual({ status: "saved" });
    expect(yield* reopened.restock({ ...returned, lines: [{ ...map, quantity: 2 }] })).toEqual({
      status: "conflict",
    });
    const replies = yield* Effect.forEach(
      ["refund", "replacement"],
      (idempotencyKey) =>
        shop.restock({
          quoteId,
          idempotencyKey,
          reason: "refund",
          lines: [{ ...map, quantity: 2 }],
        }),
      { concurrency: 2 },
    );
    expect(replies.map((result) => result.status).sort()).toEqual(["conflict", "saved"]);
    expect(yield* shop.restock({ ...returned, idempotencyKey: "one-more" })).toEqual({
      status: "conflict",
    });
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ onHand: 5, available: 5 }]);
    expect(yield* shop.staff.stockChanges({ variantId: "folded" })).toMatchObject([
      { kind: "refund", delta: 2, quoteId },
      { kind: "return", delta: 1, quoteId },
      { kind: "sale", delta: -3, quoteId },
      { kind: "hold", heldDelta: 3, quoteId },
      { kind: "adjustment", delta: 5 },
    ]);
  }),
);

it.effect("an unsold or digital line prevents the entire return from adding stock", () =>
  Effect.gen(function* () {
    const { shop, quoteId, payment } = yield* purchase();
    yield* shop.settle(payment);
    for (const variantId of [audio.variantId, "another-map"]) {
      expect(
        yield* shop.restock({
          quoteId,
          idempotencyKey: variantId,
          reason: "return",
          lines: [map, { variantId, quantity: 1 }],
        }),
      ).toEqual({ status: "conflict" });
    }
    expect(
      yield* shop.restock({
        quoteId,
        idempotencyKey: "twice",
        reason: "return",
        lines: [map, map],
      }),
    ).toEqual({ status: "invalid" });
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ onHand: 2 }]);
  }),
);

it.effect(
  "a retried partial gift refund and racing final refunds cannot exceed the amount spent",
  () =>
    Effect.gen(function* () {
      const { shop, quoteId, payment } = yield* purchase();
      yield* shop.settle(payment);
      const refund = { quoteId, amount: 125, idempotencyKey: "partial" };
      expect(yield* shop.refundGift(refund)).toEqual({ status: "saved" });
      expect(yield* commerce().refundGift(refund)).toEqual({ status: "saved" });
      expect(yield* shop.refundGift({ ...refund, amount: 150 })).toEqual({ status: "conflict" });
      const replies = yield* Effect.forEach(
        ["final", "also-final"],
        (idempotencyKey) => shop.refundGift({ quoteId, amount: 175, idempotencyKey }),
        { concurrency: 2 },
      );
      expect(replies.map((result) => result.status).sort()).toEqual(["conflict", "saved"]);
      expect((yield* shop.staff.overview()).giftCards).toMatchObject([
        { balance: 300, held: 0, available: 300 },
      ]);
      expect(yield* shop.staff.giftChanges({ giftCardId: gift.id })).toMatchObject([
        { kind: "refund", delta: 175, quoteId },
        { kind: "refund", delta: 125, quoteId },
        { kind: "sale", delta: -300, quoteId },
        { kind: "hold", heldDelta: 300, quoteId },
        { kind: "issue", delta: 300 },
      ]);
    }),
);

it.effect("goods from one sale cannot be returned against another", () =>
  Effect.gen(function* () {
    const { shop, payment } = yield* purchase();
    yield* shop.settle(payment);
    const other = { ...owner, buyer: "user:kim" };
    yield* saved(shop.site.saveCart({ ...cart, buyer: other.buyer }));
    const quote = yield* ready(shop.site.prepare(other));
    const claim = { buyer: other.buyer, quoteId: quote.id };
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    yield* shop.settle({ ...claim, checkoutId: "second", amount: 500, currency: "GBP" });
    const returned = { quoteId: quote.id, idempotencyKey: "too-many", reason: "return" } as const;
    expect(yield* shop.restock({ ...returned, lines: [{ ...map, quantity: 2 }] })).toEqual({
      status: "conflict",
    });
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ onHand: 1 }]);
  }),
);
