import { expect, it } from "@effect/vitest";
import type { PaymentRequest } from "@pakshi/payment-service";
import { defineModule, type Json } from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { access, buyer, membership, ready, recording, storefront } from "../storefront.ts";

const subscriptionsThat = (fulfil: () => Effect.Effect<void, Error>) =>
  defineModule({
    name: "subscriptions",
    options: Schema.Struct({}),
    provides: [Passes],
    layer: () =>
      Layer.succeed(Passes, {
        renewalStart: () => Effect.succeed(null),
        fulfil,
        refund: fulfil,
      }),
    make: () => Effect.succeed({}),
  });
const broken = subscriptionsThat(() =>
  Effect.fail(new Error("The subscriptions table is locked.")),
);

const failed = Effect.gen(function* () {
  const { checkout, merchant, deploy } = yield* storefront();
  const { checkoutId } = yield* ready(checkout.start(membership));
  merchant.pay(checkoutId);
  yield* checkout.webhook(merchant.notice(checkoutId));
  const outage = yield* deploy({ replacement: broken });
  yield* outage.work();
  yield* outage.giveUp();
  return { checkout, outage, merchant, checkoutId };
});

it.effect("staff see a sale whose delivery failed for good, and can try it again", () =>
  Effect.gen(function* () {
    const { checkout, checkoutId } = yield* failed;
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "paid", delivery: "failed" });
    expect((yield* checkout.staff("list", {})).items).toMatchObject([
      { checkoutId, delivery: "failed" },
    ]);
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({ fulfilment: "pending" });

    expect(yield* checkout.staff("deliver", { checkoutId })).toEqual({ started: true });
    expect(yield* checkout.get(checkoutId)).toMatchObject({ delivery: "pending" });
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ delivery: "done" });
    expect(yield* access.read.has("kim", "headland")).toBe(true);
    expect(yield* checkout.staff("deliver", { checkoutId })).toEqual({ started: false });
  }),
);

it.effect("staff see which modules a sale needs, so a missing one can be named", () =>
  Effect.gen(function* () {
    const { checkout, checkoutId } = yield* failed;
    expect(yield* checkout.get(checkoutId)).toMatchObject({ needs: ["subscriptions"] });
    expect((yield* checkout.sales([checkoutId])).get(checkoutId)).toMatchObject({
      delivery: "failed",
      needs: ["subscriptions"],
    });
    const map = yield* ready(checkout.start({ ...recording, offer: "audio" }));
    expect(yield* checkout.get(map.checkoutId)).toMatchObject({ needs: ["access"] });
  }),
);

it.effect("a sale that never arrived can be refunded, which settles it", () =>
  Effect.gen(function* () {
    const { checkout, checkoutId } = yield* failed;
    yield* checkout.refund({ checkoutId, idempotencyKey: "sorry", amount: 1500 });
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({
      delivery: "done",
      balance: { full: true, applying: false },
    });
    expect(yield* access.read.resources("kim")).toEqual(new Set());
  }),
);

it.effect("a sale is announced once when two deliveries of it overlap", () =>
  Effect.gen(function* () {
    const reached = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let deliveries = 0;
    const slow = subscriptionsThat(() =>
      Effect.promise(async () => {
        if (deliveries++) return;
        reached.resolve();
        await finish.promise;
      }),
    );
    const heard: Json[] = [];
    const { checkout, merchant } = yield* storefront({
      replacement: slow,
      onPaid: async (event) => void heard.push(event),
    });
    const { checkoutId } = yield* ready(checkout.start(membership));
    merchant.pay(checkoutId);
    const notice = merchant.notice(checkoutId);
    yield* Effect.all([checkout.webhook(notice), checkout.webhook(notice)], { concurrency: 2 });
    const first = yield* Effect.forkChild(checkout.work());
    yield* Effect.promise(() => reached.promise);
    yield* checkout.work();
    expect(heard).toHaveLength(1);
    finish.resolve();
    yield* Fiber.join(first);
    yield* checkout.work();
    expect(deliveries).toBe(2);
    expect(heard).toHaveLength(1);
  }),
);

it.effect("an open checkout is still checked after the queue gives up on its check", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    yield* checkout.loseCheck(checkoutId);
    expect(yield* checkout.waiting()).toMatchObject([{ name: "check" }]);
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
  }),
);

it.effect("work that the queue lost is picked up again within the hour", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const buy = Effect.fnUntraced(function* (offer: string) {
      const input = { ...recording, offer, idempotencyKey: offer };
      return (yield* ready(checkout.start(input))).checkoutId;
    });
    yield* checkout.drain();
    const paid = yield* buy("audio");
    merchant.pay(paid);
    yield* checkout.webhook(merchant.notice(paid));
    const abandoned = yield* buy("beach");
    yield* checkout.loseQueue();
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    expect(yield* checkout.get(paid)).toMatchObject({ delivery: "done" });
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    expect(yield* checkout.get(abandoned)).toMatchObject({ status: "expired" });

    merchant.nextStatus = "pending";
    yield* checkout.refund({ checkoutId: paid, idempotencyKey: "half", amount: 400 });
    yield* checkout.loseQueue();
    merchant.reported = { status: "succeeded" };
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    yield* checkout.drain();
    expect(yield* checkout.balance(paid)).toMatchObject({ refunded: 400, applying: false });

    yield* checkout.refund({ checkoutId: paid, idempotencyKey: "rest", amount: 400 });
    yield* checkout.loseQueue();
    expect(yield* checkout.balance(paid)).toMatchObject({ applying: true });
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    expect(yield* checkout.balance(paid)).toMatchObject({ full: true, applying: false });
    expect(yield* access.read.resources("kim")).toEqual(new Set());
  }),
);

it.effect("a site with nothing open gives the queue nothing to do", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.drain();
    yield* TestClock.adjust("5 minutes");
    yield* checkout.drain();
    expect(yield* checkout.waiting()).toEqual([]);
  }),
);

it.effect("a buyer's request that dies at the provider leaves a check behind", () =>
  Effect.gen(function* () {
    const reached = Promise.withResolvers<string>();
    class Silent extends RefundingMerchant {
      override async start(request: PaymentRequest) {
        await super.start(request);
        reached.resolve(request.checkoutId);
        return new Promise<never>(() => {});
      }
    }
    const { checkout, merchant } = yield* storefront({ merchant: new Silent() });
    const request = yield* Effect.forkChild(checkout.start(recording));
    const checkoutId = yield* Effect.promise(() => reached.promise);
    yield* Fiber.interrupt(request);
    merchant.pay(checkoutId);
    yield* TestClock.adjust("29 seconds");
    yield* checkout.drain();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "pending" });
    yield* TestClock.adjust("1 second");
    yield* checkout.drain();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "paid", delivery: "done" });
  }),
);
