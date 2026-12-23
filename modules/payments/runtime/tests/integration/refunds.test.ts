import { expect, it } from "@effect/vitest";
import type { PaymentRefund, RefundRequest } from "@pakshi/payment-service";
import { env } from "cloudflare:workers";
import { Effect, Equal } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makePayments } from "../../src/index.ts";
import { audio, Merchant, open, setup } from "../merchant.ts";

class RefundingMerchant extends Merchant {
  readonly issued = new Map<string, { request: RefundRequest; result: PaymentRefund }>();
  nextStatus: PaymentRefund["status"] = "succeeded";
  loseRefundReply = false;
  reported: Partial<PaymentRefund> = {};

  readonly refunds = {
    start: async (request: RefundRequest) => {
      const previous = this.issued.get(request.reference);
      if (previous) {
        if (!Equal.equals(previous.request, request)) throw new Error("Different refund terms");
        return previous.result;
      }
      const result: PaymentRefund = {
        id: crypto.randomUUID(),
        paymentId: request.payment.paymentId,
        amount: request.amount,
        currency: request.payment.currency,
        status: this.nextStatus,
      };
      this.issued.set(request.reference, { request, result });
      if (this.loseRefundReply) throw new Error("Reply lost");
      return result;
    },
    read: async (request: RefundRequest, refundId: string) => {
      const item = this.issued.get(request.reference);
      if (!item || item.result.id !== refundId || !Equal.equals(request, item.request)) {
        throw new Error("Missing refund");
      }
      return { ...item.result, ...this.reported };
    },
  };
}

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

it.effect(
  "a lost refund reply reuses its original reference and creation time after a database restore",
  () =>
    Effect.gen(function* () {
      const { merchant, config, request, payments, reversals } = yield* paid();
      merchant.loseRefundReply = true;
      expect(yield* payments.refund(request)).toEqual({ status: "pending", refunded: 0 });
      const restored = makePayments({ ...config, db: env.RESTORED });
      yield* restored.initialize();
      yield* TestClock.adjust("1 hour");
      expect(yield* restored.recover(audio)).toMatchObject({ status: "paid", refunded: 0 });
      expect(yield* restored.refund({ ...request, idempotencyKey: "second" })).toEqual({
        status: "excess",
      });
      yield* restored.drain();
      expect(yield* restored.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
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
    yield* TestClock.adjust("1 minute");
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

it.effect(
  "a full refund remains final across a restore and never spends the same money twice",
  () =>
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
      const restored = makePayments({ ...config, db: env.RESTORED });
      yield* restored.initialize();
      expect(yield* restored.recover(audio)).toMatchObject({ status: "paid", refunded: 800 });
      expect(yield* restored.refund({ ...request, idempotencyKey: "another-refund" })).toEqual({
        status: "excess",
      });
      expect(yield* restored.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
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
