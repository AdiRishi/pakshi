import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makeCheckout } from "../../src/index.ts";
import { Merchant } from "../merchant.ts";
import { buyer, ready, recording, storefront } from "../storefront.ts";

const paid = Effect.gen(function* () {
  const { checkout, merchant, options, access, recipientId } = yield* storefront();
  const { checkoutId } = yield* ready(checkout.start({ ...recording, recipientId }));
  merchant.pay(checkoutId, "charge-1");
  yield* checkout.webhook(merchant.notice(checkoutId));
  yield* checkout.drain();
  const request = { checkoutId, amount: 800, idempotencyKey: "return-1" };
  const canListen = access.read.has("kim", "harbour-loop");
  return { checkout, merchant, options, request, checkoutId, canListen };
});

it.effect("refunds require a paid checkout, a capable merchant and a positive exact amount", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, recipientId } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start({ ...recording, recipientId }));
    const input = { checkoutId, amount: 800, idempotencyKey: "return-1" };
    expect(yield* checkout.refund(input)).toEqual({ status: "unpaid" });
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    const replaced = makeCheckout({ ...options, provider: new Merchant("without-refunds") });
    expect(yield* replaced.refund(input)).toEqual({ status: "unsupported" });
    for (const amount of [-10, 0, 0.01, Number.MAX_SAFE_INTEGER + 1])
      expect(yield* checkout.refund({ ...input, amount })).toEqual({ status: "invalid" });
  }),
);

it.effect("access survives partial refunds and ends with the one that completes them", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, request, checkoutId, canListen } = yield* paid;
    const partial = { ...request, amount: 200 };
    expect(yield* checkout.refund(partial)).toEqual({ status: "succeeded", refunded: 200 });
    expect(yield* checkout.refund(request)).toEqual({ status: "conflict" });
    yield* checkout.drain();
    expect(yield* canListen).toBe(true);
    const switched = makeCheckout({
      ...options,
      provider: new Merchant("second"),
      previousProviders: [merchant],
    });
    const balance = { ...request, amount: 600, idempotencyKey: "return-2" };
    expect(yield* switched.refund(balance)).toEqual({ status: "succeeded", refunded: 800 });
    yield* switched.drain();
    expect(yield* canListen).toBe(false);
    expect(yield* switched.status({ checkoutId, buyer })).toMatchObject({
      status: "paid",
      refunded: 800,
    });
    expect(yield* switched.refund(partial)).toEqual({ status: "succeeded", refunded: 800 });
    expect(merchant.issued.size).toBe(2);
  }),
);

it.effect("concurrent refund requests reserve the balance once until a pending refund fails", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, request } = yield* paid;
    merchant.nextStatus = "pending";
    const first = { ...request, amount: 500 };
    const second = { ...first, idempotencyKey: "return-2" };
    const results = yield* Effect.all(
      [checkout.refund(first), makeCheckout(options).refund(second)],
      { concurrency: "unbounded" },
    );
    expect(results.map((item) => item.status).sort()).toEqual(["excess", "pending"]);
    expect(merchant.issued.size).toBe(1);
    const pending = results[0].status === "pending" ? first : second;
    expect(yield* checkout.refund(pending)).toEqual({ status: "pending", refunded: 0 });
    const full = { ...request, idempotencyKey: "full" };
    expect(yield* checkout.refund(full)).toEqual({ status: "excess" });
    merchant.reported = { status: "failed" };
    yield* TestClock.adjust("1 minute");
    yield* checkout.drain();
    expect(yield* checkout.refund(pending)).toEqual({ status: "failed", refunded: 0 });
    merchant.reported = {};
    merchant.nextStatus = "succeeded";
    expect(yield* checkout.refund(full)).toEqual({ status: "succeeded", refunded: 800 });
  }),
);

it.effect("a lost refund reply reuses its original reference and creation time", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, canListen } = yield* paid;
    merchant.loseRefundReply = true;
    expect(yield* checkout.refund(request)).toEqual({ status: "pending", refunded: 0 });
    yield* TestClock.adjust("1 hour");
    expect(yield* checkout.refund({ ...request, idempotencyKey: "second" })).toEqual({
      status: "excess",
    });
    yield* checkout.drain();
    expect(yield* checkout.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
    expect(merchant.issued.size).toBe(1);
    expect(yield* canListen).toBe(false);
  }),
);

it.effect("no refund is final until the merchant's record matches it", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, canListen } = yield* paid;
    for (const mismatch of [{ amount: 799 }, { currency: "USD" }, { paymentId: "another" }]) {
      merchant.reported = mismatch;
      expect(yield* checkout.refund(request)).toEqual({ status: "pending", refunded: 0 });
      yield* TestClock.adjust("1 minute");
      yield* checkout.drain();
      expect(yield* canListen).toBe(true);
    }
    merchant.reported = {};
    yield* TestClock.adjust("10 minutes");
    yield* checkout.drain();
    expect(yield* canListen).toBe(false);
    expect(merchant.issued.size).toBe(1);
  }),
);

it.effect("concurrent full refunds spend the money once", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, request } = yield* paid;
    const replies = yield* Effect.all(
      Array.from({ length: 5 }, () => makeCheckout(options).refund(request)),
      { concurrency: "unbounded" },
    );
    for (const { status } of replies) expect(["pending", "succeeded"]).toContain(status);
    expect(yield* checkout.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
    expect(yield* checkout.refund({ ...request, idempotencyKey: "another" })).toEqual({
      status: "excess",
    });
    expect(merchant.issued.size).toBe(1);
  }),
);

it.effect("a refund before fulfilment never leaves the buyer with access", () =>
  Effect.gen(function* () {
    const { checkout, merchant, access, recipientId } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start({ ...recording, recipientId }));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.refund({ checkoutId, amount: 800, idempotencyKey: "at-once" });
    yield* checkout.drain();
    yield* checkout.drain();
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(false);
    expect((yield* checkout.staff.get({ checkoutId }))?.balance).toMatchObject({
      full: true,
      applying: false,
    });
  }),
);

it.effect("staff can try again after the merchant refuses a refund", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    merchant.nextStatus = "rejected";
    const nextKey = Effect.map(checkout.staff.get({ checkoutId }), (item) => item?.balance.nextKey);
    const first = yield* nextKey;
    if (!first) throw new Error("Refund unavailable");
    expect(yield* checkout.refund({ ...request, idempotencyKey: first })).toEqual({
      status: "failed",
      refunded: 0,
    });
    merchant.nextStatus = "succeeded";
    const next = yield* nextKey;
    if (!next) throw new Error("Refund unavailable");
    expect(next).not.toBe(first);
    const small = { checkoutId, amount: 100, idempotencyKey: next };
    expect(yield* checkout.refund(small)).toEqual({ status: "succeeded", refunded: 100 });
    yield* checkout.drain();
    const { balance } = (yield* checkout.staff.list()).items[0] ?? {};
    expect(balance).toMatchObject({ failed: false, unconfirmed: true });
    const last = yield* nextKey;
    if (!last) throw new Error("Refund unavailable");
    const rest = { checkoutId, amount: 700, idempotencyKey: last };
    expect(yield* checkout.refund(rest)).toEqual({ status: "succeeded", refunded: 800 });
    expect((yield* checkout.staff.get({ checkoutId }))?.balance).toMatchObject({
      full: true,
      unconfirmed: false,
    });
  }),
);
