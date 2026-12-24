import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makePayments } from "../../src/index.ts";
import { audio, Merchant, RefundingMerchant, open, setup } from "../merchant.ts";

const paid = Effect.fnUntraced(function* () {
  const merchant = new RefundingMerchant();
  const fixture = yield* setup({ provider: merchant });
  const { checkoutId } = yield* open(fixture.payments);
  merchant.pay(checkoutId, "charge-1");
  yield* fixture.payments.webhook(merchant.notice(checkoutId));
  const request = { checkoutId, amount: 800, idempotencyKey: "return-1" };
  return { ...fixture, merchant, request, checkoutId };
});

it.effect("refunds require a paid checkout, a capable merchant and a positive exact amount", () =>
  Effect.gen(function* () {
    const { payments, merchant } = yield* setup();
    const { checkoutId } = yield* open(payments);
    const input = { checkoutId, amount: 800, idempotencyKey: "return-1" };
    expect(yield* payments.refund(input)).toEqual({ status: "unpaid" });
    merchant.pay(checkoutId);
    yield* payments.drain();
    expect(yield* payments.refund(input)).toEqual({ status: "unsupported" });
    for (const amount of [-10, 0, 0.01, Number.MAX_SAFE_INTEGER + 1]) {
      expect(yield* payments.refund({ ...input, amount })).toEqual({ status: "invalid" });
    }
  }),
);

it.effect("partial refunds report the cumulative verified amount for just the original grant", () =>
  Effect.gen(function* () {
    const { checkoutId, config, merchant, request, payments, reversals, grants } = yield* paid();
    const partial = { ...request, amount: 200 };
    expect(yield* payments.refund(partial)).toEqual({ status: "succeeded", refunded: 200 });
    expect(yield* payments.refund(request)).toEqual({ status: "conflict" });
    yield* payments.drain();
    expect(grants.get(checkoutId)?.fulfilment).toEqual(audio.fulfilment);
    expect([...reversals.values()]).toMatchObject([
      {
        checkoutId,
        paymentId: "charge-1",
        amount: 800,
        refunded: 200,
        buyer: "user:alex",
        fulfilment: { kind: "access", customerId: "kim", resource: "harbour-loop" },
      },
    ]);
    const switched = makePayments({
      ...config,
      provider: new Merchant("second"),
      previousProviders: [merchant],
    });
    const balance = { ...request, amount: 600, idempotencyKey: "return-2" };
    expect(yield* switched.refund(balance)).toEqual({ status: "succeeded", refunded: 800 });
    yield* switched.drain();
    expect([...reversals.values()].map((entry) => entry.refunded)).toEqual([200, 800]);
    expect(yield* switched.status({ checkoutId, buyer: audio.buyer })).toMatchObject({
      status: "paid",
      refunded: 800,
    });
    expect(yield* switched.refund(partial)).toEqual({ status: "succeeded", refunded: 800 });
    expect(merchant.issued.size).toBe(2);
  }),
);

it.effect("concurrent refund requests reserve the balance once until a pending refund fails", () =>
  Effect.gen(function* () {
    const { merchant, config, payments, request } = yield* paid();
    merchant.nextStatus = "pending";
    const first = { ...request, amount: 500 };
    const second = { ...first, idempotencyKey: "return-2" };
    const results = yield* Effect.all(
      [payments.refund(first), makePayments(config).refund(second)],
      { concurrency: "unbounded" },
    );
    expect(results.map((item) => item.status).sort()).toEqual(["excess", "pending"]);
    expect(merchant.issued.size).toBe(1);
    const pending = results[0].status === "pending" ? first : second;
    expect(yield* payments.refund(pending)).toEqual({ status: "pending", refunded: 0 });
    expect(yield* payments.refund({ ...request, idempotencyKey: "full" })).toEqual({
      status: "excess",
    });
    merchant.reported = { status: "failed" };
    yield* TestClock.adjust("1 minute");
    yield* payments.drain();
    expect(yield* payments.refund(pending)).toEqual({ status: "failed", refunded: 0 });
    merchant.reported = {};
    merchant.nextStatus = "succeeded";
    expect(yield* payments.refund({ ...request, idempotencyKey: "full" })).toEqual({
      status: "succeeded",
      refunded: 800,
    });
  }),
);

it.effect("a lost refund reply reuses its original reference and creation time", () =>
  Effect.gen(function* () {
    const { merchant, request, payments, reversals } = yield* paid();
    merchant.loseRefundReply = true;
    expect(yield* payments.refund(request)).toEqual({ status: "pending", refunded: 0 });
    yield* TestClock.adjust("1 hour");
    expect(yield* payments.recover(audio)).toMatchObject({ status: "paid", refunded: 0 });
    expect(yield* payments.refund({ ...request, idempotencyKey: "second" })).toEqual({
      status: "excess",
    });
    yield* payments.drain();
    expect(yield* payments.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
    expect(merchant.issued.size).toBe(1);
    expect([...reversals.values()]).toMatchObject([
      { checkoutId: request.checkoutId, refunded: 800 },
    ]);
  }),
);

it.effect("no refund is final until a matching status read confirms the provider's result", () =>
  Effect.gen(function* () {
    const { merchant, payments, request, reversals } = yield* paid();
    for (const mismatch of [
      { amount: 799 },
      { currency: "USD" },
      { paymentId: "another" },
      { id: "other" },
    ]) {
      merchant.reported = mismatch;
      expect(yield* payments.refund(request)).toEqual({ status: "pending", refunded: 0 });
      yield* TestClock.adjust("1 minute");
      yield* payments.drain();
      expect(reversals.size).toBe(0);
    }
    merchant.reported = {};
    yield* TestClock.adjust("10 minutes");
    yield* payments.drain();
    expect([...reversals.values()]).toMatchObject([{ refunded: 800 }]);
    expect(merchant.issued.size).toBe(1);
  }),
);

it.effect(
  "refund follow-up can retry after payment fulfilment without issuing another refund",
  () =>
    Effect.gen(function* () {
      const { merchant, payments, config, request, reversals } = yield* paid();
      yield* payments.refund(request);
      const unavailable = makePayments({
        ...config,
        onRefund: () => Effect.fail("Orders unavailable"),
      });
      yield* unavailable.drain();
      expect(reversals.size).toBe(0);
      expect(yield* unavailable.recover(audio)).toMatchObject({ status: "paid", refunded: 800 });
      yield* TestClock.adjust("1 minute");
      yield* payments.drain();
      expect([...reversals.values()]).toMatchObject([
        { checkoutId: request.checkoutId, refunded: 800 },
      ]);
      expect(merchant.issued.size).toBe(1);
    }),
);

it.effect("concurrent full refunds spend the money once", () =>
  Effect.gen(function* () {
    const { config, merchant, payments, request } = yield* paid();
    const concurrent = yield* Effect.all(
      Array.from({ length: 5 }, () => makePayments(config).refund(request)),
      { concurrency: "unbounded" },
    );
    expect(concurrent.every(({ status }) => status === "pending" || status === "succeeded")).toBe(
      true,
    );
    expect(yield* payments.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
    expect(yield* payments.recover(audio)).toMatchObject({ status: "paid", refunded: 800 });
    expect(yield* payments.refund({ ...request, idempotencyKey: "another-refund" })).toEqual({
      status: "excess",
    });
    expect(yield* payments.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
    expect(merchant.issued.size).toBe(1);
  }),
);

it.effect("a lost grant acknowledgement cannot hold up a verified refund", () =>
  Effect.gen(function* () {
    const { config, request, reversals, grants, payments } = yield* paid();
    const interrupted = makePayments({
      ...config,
      fulfil: (checkout) => Effect.andThen(config.fulfil(checkout), Effect.fail("Reply lost")),
    });
    yield* interrupted.drain();
    expect(grants.has(request.checkoutId)).toBe(true);
    yield* payments.refund(request);
    yield* payments.drain();
    expect([...reversals.values()]).toMatchObject([
      { checkoutId: request.checkoutId, refunded: 800 },
    ]);
    expect(yield* payments.recover(audio)).toMatchObject({
      status: "paid",
      fulfilment: "pending",
      refunded: 800,
    });
  }),
);

it.effect("staff can try again after the merchant refuses a refund", () =>
  Effect.gen(function* () {
    const { merchant, payments, request, checkoutId } = yield* paid();
    merchant.nextStatus = "rejected";
    const staff = Effect.map(payments.staff.get({ checkoutId }), (item) => item?.balance);
    const first = (yield* staff)?.nextKey;
    if (!first) throw new Error("Refund unavailable");
    expect(yield* payments.refund({ ...request, idempotencyKey: first })).toEqual({
      status: "failed",
      refunded: 0,
    });
    merchant.nextStatus = "succeeded";
    const next = (yield* staff)?.nextKey;
    if (!next) throw new Error("Refund unavailable");
    expect(next).not.toBe(first);
    expect(yield* payments.refund({ ...request, idempotencyKey: next })).toEqual({
      status: "succeeded",
      refunded: 800,
    });
  }),
);
