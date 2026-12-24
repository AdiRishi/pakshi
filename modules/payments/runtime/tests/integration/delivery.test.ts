import { expect, it } from "@effect/vitest";
import { Orders, type Order } from "@pakshi/order-service";
import type { PaymentRequest } from "@pakshi/payment-service";
import { defineModule, type Json } from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import subscriptions from "@pakshi/subscriptions-runtime";
import { RefundingMerchant } from "@repo/store-fixture";
import { env } from "cloudflare:workers";
import { Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { access, buyer, map, membership, ready, recording, storefront } from "../storefront.ts";

const subscriptionsThat = (fulfil: () => Effect.Effect<void, Error>) =>
  defineModule({
    name: "subscriptions",
    options: Schema.Struct({}),
    provides: [Passes],
    migrations: subscriptions.migrations,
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
    expect(yield* access.has("kim", "headland")).toBe(true);
    expect(yield* checkout.staff("deliver", { checkoutId })).toEqual({ started: false });
  }),
);

it.effect("the hourly pass starts no second delivery while the queue is still retrying", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(membership));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    const outage = yield* deploy({ replacement: broken });
    yield* outage.work();
    for (let hour = 0; hour < 2; hour += 1) {
      yield* TestClock.adjust("1 hour");
      yield* outage.drain();
    }
    expect(outage.queued("deliver")).toBe(1);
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
    expect(yield* access.resources("kim")).toEqual(new Set());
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
    yield* checkout.webhook(merchant.notice(checkoutId));
    const first = yield* Effect.forkChild(checkout.work());
    yield* Effect.promise(() => reached.promise);
    yield* checkout.deliverAgain(checkoutId);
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
    yield* checkout.status({ buyer, checkoutId: paid });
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
    expect(yield* access.resources("kim")).toEqual(new Set());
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

it.effect("staff can refund the rest of a sale that never arrives, after a partial refund", () =>
  Effect.gen(function* () {
    const { outage, checkoutId } = yield* failed;
    const refund = Effect.fnUntraced(function* (amount: number) {
      const { nextKey } = yield* outage.balance(checkoutId);
      if (!nextKey) throw new Error("Staff cannot refund");
      return yield* outage.staff("refund", { checkoutId, idempotencyKey: nextKey, amount });
    });
    expect(yield* refund(500)).toEqual({ status: "succeeded", refunded: 500 });
    yield* outage.work();
    expect(yield* outage.get(checkoutId)).toMatchObject({
      delivery: "failed",
      balance: { refunded: 500, applying: false },
    });
    expect(yield* refund(1000)).toEqual({ status: "succeeded", refunded: 1500 });
  }),
);

it.effect("an order hears of a refund made while it was being placed", () =>
  Effect.gen(function* () {
    const reached = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const order = { change: 0, refunded: 0 };
    let placing = 0;
    const placed = {
      orderId: "ord_1",
      number: 1,
      contact: { name: "kim", email: "kim@walks.example" },
      checkoutId: "map",
      createdAt: 0,
      status: "placed",
      amount: 500,
      currency: "GBP",
      refunded: 0,
      terms: {
        reference: "map",
        lines: [],
        delivery: { kind: "collection", label: "Clock tower" },
        subtotal: 500,
        discount: 0,
        shipping: 0,
        shippingTax: 0,
        tax: 0,
        taxMode: "inclusive",
        giftCard: 0,
        stockedBy: null,
      },
      tracking: null,
      returned: [],
    } satisfies Order;
    const orders = defineModule({
      name: "orders",
      options: Schema.Struct({}),
      provides: [Orders],
      layer: () =>
        Layer.succeed(Orders, {
          fulfil: () =>
            Effect.tryPromise({
              async try() {
                if (placing++) throw new Error("locked");
                reached.resolve();
                await finish.promise;
                placing = 0;
                return placed;
              },
              catch: () => new Error("The orders table is locked."),
            }),
          refund: ({ change, refunded }) =>
            Effect.sync(() => {
              if (change > order.change) Object.assign(order, { change, refunded });
            }),
        }),
      make: () => Effect.succeed({}),
    });
    const { checkout, merchant } = yield* storefront({ replacement: orders });
    const { checkoutId } = yield* ready(checkout.start(map));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    const first = yield* Effect.forkChild(checkout.work());
    yield* Effect.promise(() => reached.promise);
    yield* checkout.refund({ checkoutId, idempotencyKey: "crease", amount: 200 });
    yield* checkout.deliverAgain(checkoutId);
    expect(yield* checkout.balance(checkoutId)).toMatchObject({ applying: false });
    finish.resolve();
    yield* Fiber.join(first);
    expect(order).toMatchObject({ refunded: 200 });
    expect(yield* checkout.get(checkoutId)).toMatchObject({
      delivery: "done",
      balance: { refunded: 200, applying: false },
    });
  }),
);

it.effect("a sale that staff completed leaves no failure behind in Activity", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(membership));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    const outage = yield* deploy({ replacement: broken });
    yield* outage.drain();
    yield* TestClock.adjust("1 hour");
    yield* outage.drain();
    yield* outage.giveUp();
    const failures = Effect.promise(async () => {
      const { results } = await env.DB.prepare("SELECT status FROM jobs_failures").all();
      return results;
    });
    expect(yield* failures).toEqual([{ status: "failed" }]);
    expect(yield* checkout.staff("deliver", { checkoutId })).toEqual({ started: true });
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ delivery: "done" });
    expect(yield* failures).toEqual([]);
  }),
);
