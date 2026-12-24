import { expect, it } from "@effect/vitest";
import { defineModule, type Json } from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import subscriptions from "@pakshi/subscriptions-runtime";
import { Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { access, buyer, membership, ready, recording, storefront } from "../storefront.ts";

const subscriptionsThat = (fulfil: () => Effect.Effect<void, Error>) =>
  defineModule({
    name: "subscriptions",
    options: Schema.Struct({}),
    provides: [Passes],
    migrations: subscriptions.migrations,
    layer: () =>
      Layer.succeed(Passes, {
        sells: () => {},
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
    const problems = yield* checkout.problems();
    expect(problems.find(({ module }) => module === "payments")).toMatchObject({
      for: "staff",
      open: "/payments?status=undelivered",
    });
    const search = { q: "KIM@walks", status: "undelivered" } as const;
    expect((yield* checkout.staff("list", search)).items).toMatchObject([
      { checkoutId, contact: { email: "kim@walks.example" } },
    ]);
    expect((yield* checkout.staff("list", {})).items).toMatchObject([
      { checkoutId, delivery: "failed" },
    ]);
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({ fulfilment: "pending" });

    expect(yield* checkout.staff("deliver", { checkoutId })).toEqual({ started: true });
    expect(yield* checkout.get(checkoutId)).toMatchObject({ delivery: "pending" });
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ delivery: "done" });
    expect((yield* checkout.staff("list", { status: "undelivered" })).items).toEqual([]);
    expect(yield* checkout.problems()).toEqual([]);
    expect(yield* access.has("kim", "headland")).toBe(true);
    expect(yield* checkout.staff("deliver", { checkoutId })).toEqual({ started: false });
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
