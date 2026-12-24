import { expect, it } from "@effect/vitest";
import { Merchant } from "@repo/store-fixture";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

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
