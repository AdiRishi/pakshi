import { expect, it } from "@effect/vitest";
import { Merchant } from "@repo/store-fixture";
import { Effect, Fiber } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";

import { access, buyer, ready, recording, storefront } from "../storefront.ts";

const paid = Effect.gen(function* () {
  const { checkout, merchant, deploy } = yield* storefront();
  const { checkoutId } = yield* ready(checkout.start(recording));
  merchant.pay(checkoutId, "charge-1");
  yield* checkout.webhook(merchant.notice(checkoutId));
  yield* checkout.drain();
  const request = { checkoutId, amount: 800, idempotencyKey: "return-1" };
  const canListen = access.has("kim", "harbour-loop");
  return { checkout, merchant, deploy, request, checkoutId, canListen };
});

it.effect("refunds require a paid checkout, a capable merchant and a positive exact amount", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    const input = { checkoutId, amount: 800, idempotencyKey: "return-1" };
    expect(yield* checkout.refund(input)).toEqual({ status: "unpaid" });
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    const cash = new Merchant("without-refunds");
    const other = yield* deploy({ merchants: [cash, merchant] });
    const second = yield* ready(other.start({ ...recording, idempotencyKey: "second" }));
    cash.pay(second.checkoutId);
    yield* other.webhook(cash.notice(second.checkoutId));
    yield* other.work();
    expect(yield* other.refund({ ...input, ...second, idempotencyKey: "cash" })).toEqual({
      status: "unsupported",
    });
    expect(yield* checkout.refund({ ...input, amount: 0 })).toEqual({ status: "invalid" });
    for (const amount of [-10, 0.01, Number.MAX_SAFE_INTEGER + 1])
      expect(yield* Effect.flip(checkout.refund({ ...input, amount }))).toMatchObject({
        _tag: "InvalidInput",
      });
  }),
);

it.effect("access survives partial refunds and ends with the one that completes them", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy, request, checkoutId, canListen } = yield* paid;
    const partial = { ...request, amount: 200 };
    expect(yield* checkout.refund(partial)).toEqual({ status: "succeeded", refunded: 200 });
    expect(yield* checkout.refund(request)).toEqual({ status: "conflict" });
    yield* checkout.drain();
    expect(yield* canListen).toBe(true);
    const switched = yield* deploy({ merchants: [new Merchant("second"), merchant] });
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

it.effect("a refund cannot be larger than what is left of the charge", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    yield* checkout.refund({ ...request, amount: 200 });
    yield* checkout.drain();
    const next = { checkoutId, idempotencyKey: "return-2" };
    expect(yield* checkout.refund({ ...next, amount: 601 })).toEqual({ status: "excess" });
    expect(merchant.issued.size).toBe(1);
    expect(yield* checkout.refund({ ...next, amount: 600 })).toEqual({
      status: "succeeded",
      refunded: 800,
    });
  }),
);

it.effect("two staff refunding from the same page reserve the balance once until it fails", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    merchant.nextStatus = "pending";
    const { nextKey } = yield* checkout.balance(checkoutId);
    if (!nextKey) throw new Error("Refund unavailable");
    const results = yield* Effect.forEach(
      [500, 300],
      (amount) => checkout.staff("refund", { checkoutId, idempotencyKey: nextKey, amount }),
      { concurrency: "unbounded" },
    );
    expect(results.map(({ status }) => status).sort()).toEqual(["conflict", "pending"]);
    expect(merchant.issued.size).toBe(1);
    const full = { ...request, idempotencyKey: "full" };
    expect(yield* checkout.refund(full)).toEqual({ status: "conflict" });
    merchant.reported = { status: "failed" };
    yield* TestClock.adjust("1 minute");
    yield* checkout.drain();
    expect(yield* checkout.balance(checkoutId)).toMatchObject({ failed: true, refunded: 0 });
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
      status: "conflict",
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
    const { checkout, merchant, request } = yield* paid;
    const replies = yield* Effect.all(
      Array.from({ length: 5 }, () => checkout.refund(request)),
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
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    yield* checkout.status({ buyer, checkoutId });
    yield* checkout.refund({ checkoutId, amount: 800, idempotencyKey: "at-once" });
    yield* checkout.drain();
    yield* checkout.drain();
    expect(yield* access.has("kim", "harbour-loop")).toBe(false);
    expect((yield* checkout.get(checkoutId)).balance).toMatchObject({
      full: true,
      applying: false,
    });
  }),
);

it.effect("staff can try again after the merchant refuses a refund", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    merchant.nextStatus = "rejected";
    const nextKey = Effect.map(checkout.get(checkoutId), (item) => item?.balance.nextKey);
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
    const { balance } = (yield* checkout.staff("list", {})).items[0] ?? {};
    expect(balance).toMatchObject({ failed: false, unconfirmed: true });
    const last = yield* nextKey;
    if (!last) throw new Error("Refund unavailable");
    const rest = { checkoutId, amount: 700, idempotencyKey: last };
    expect(yield* checkout.refund(rest)).toEqual({ status: "succeeded", refunded: 800 });
    expect((yield* checkout.get(checkoutId)).balance).toMatchObject({
      full: true,
      unconfirmed: false,
    });
  }),
);

it.effect("the merchant gets one request at a time for a refund", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    const asked = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    const { start } = merchant.refunds;
    const requests = vi.spyOn(merchant.refunds, "start").mockImplementation(async (sent) => {
      asked.resolve();
      await reply.promise;
      return start(sent);
    });
    const first = yield* Effect.forkChild(checkout.refund(request));
    yield* Effect.promise(() => asked.promise);
    expect(yield* checkout.refund(request)).toEqual({ status: "pending", refunded: 0 });
    yield* checkout.checkRefundsNow(checkoutId);
    expect(requests).toHaveBeenCalledTimes(1);
    reply.resolve();
    expect(yield* Fiber.join(first)).toEqual({ status: "succeeded", refunded: 800 });
  }),
);

it.effect("a refund that worked counts, even if a repeat was refused first", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    const asked = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    const { start } = merchant.refunds;
    vi.spyOn(merchant.refunds, "start")
      .mockImplementationOnce(async (sent) => {
        asked.resolve();
        await reply.promise;
        return start(sent);
      })
      .mockResolvedValueOnce({ status: "rejected" });
    const first = yield* Effect.forkChild(checkout.refund(request));
    yield* Effect.promise(() => asked.promise);
    yield* TestClock.adjust("31 seconds");
    expect(yield* checkout.refund(request)).toEqual({ status: "failed", refunded: 0 });
    reply.resolve();
    expect(yield* Fiber.join(first)).toEqual({ status: "succeeded", refunded: 800 });
    expect(yield* checkout.balance(checkoutId)).toMatchObject({
      full: true,
      failed: false,
      unconfirmed: false,
    });
  }),
);

it.effect("a refund whose request died is sent again half a minute later", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    const asked = Promise.withResolvers<void>();
    vi.spyOn(merchant.refunds, "start").mockImplementationOnce(async () => {
      asked.resolve();
      return new Promise<never>(() => {});
    });
    const died = yield* Effect.forkChild(checkout.refund(request));
    yield* Effect.promise(() => asked.promise);
    yield* Fiber.interrupt(died);
    yield* TestClock.adjust("30 seconds");
    yield* checkout.drain();
    expect(yield* checkout.balance(checkoutId)).toMatchObject({ full: true, applying: false });
  }),
);
