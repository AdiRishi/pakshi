import { expect, it } from "@effect/vitest";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { basket, shop } from "../basket.ts";
import { ready, recording, storefront } from "../storefront.ts";

it.effect("staff close a checkout by hand once the provider has been silent for a day", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, deploy } = site;
    const { checkoutId } = yield* ready(checkout.confirm(yield* basket(site)));
    const unpaid = { checkoutId, outcome: "unpaid" } as const;
    const next = new RefundingMerchant("acct_new", merchant.provider);
    merchant.unavailable = true;
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    expect(yield* checkout.staff("settle", unpaid)).toEqual({ status: "early" });
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "pending", unanswered: [] });
    expect(yield* checkout.problems()).toEqual([]);

    yield* TestClock.adjust("1 day");
    yield* checkout.drain();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ unanswered: [{ kind: "payment" }] });
    expect(yield* checkout.problems()).toMatchObject([
      { module: "payments", for: "staff", open: `/payments/${checkoutId}` },
    ]);
    expect((yield* Effect.flip(deploy({ merchants: [next] }))).message).toContain(
      "If the provider has not answered for a day, settle it by hand in Studio, under Payments.",
    );
    expect(yield* checkout.staff("settle", unpaid)).toEqual({ status: "settled" });
    expect(yield* checkout.get(checkoutId)).toMatchObject({
      status: "expired",
      settled: { by: "priya", at: 25 * 60 * 60 * 1000 },
      unanswered: [],
    });
    expect(yield* checkout.problems()).toEqual([]);
    const { stock, giftCards } = yield* commerce.staff.overview();
    expect(stock).toMatchObject([{ held: 0, available: 5 }]);
    expect(giftCards).toMatchObject([{ held: 0, available: 300 }]);
    yield* deploy({ merchants: [next] });
  }),
);

it.effect("a provider that answers again has the last word", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.unavailable = true;
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    yield* TestClock.adjust("1 day");
    yield* checkout.drain();
    merchant.pay(checkoutId);
    merchant.unavailable = false;
    expect(yield* checkout.staff("settle", { checkoutId, outcome: "unpaid" })).toEqual({
      status: "early",
    });
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "paid", settled: null });

    merchant.unavailable = true;
    yield* TestClock.adjust("1 hour");
    yield* checkout.reconcile(checkoutId);
    yield* TestClock.adjust("1 day");
    expect(yield* checkout.staff("settle", { checkoutId, outcome: "unpaid" })).toEqual({
      status: "conflict",
    });
  }),
);

it.effect("a slow refund that worked replaces what staff recorded meanwhile", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.work();
    const { start } = merchant.refunds;
    const requests = vi.spyOn(merchant.refunds, "start").mockRejectedValue(new Error("Down"));
    yield* checkout.refund({ checkoutId, idempotencyKey: "sorry", amount: 800 });
    yield* TestClock.adjust("1 day");
    const [item] = (yield* checkout.get(checkoutId)).unanswered;
    if (item?.kind !== "refund") throw new Error("Nothing to settle");
    const asked = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    requests.mockImplementation(async (request) => {
      asked.resolve();
      await reply.promise;
      return start(request);
    });
    const slow = yield* Effect.forkChild(checkout.checkRefundsNow(checkoutId));
    yield* Effect.promise(() => asked.promise);
    const { reference } = item;
    expect(yield* checkout.staff("settle", { checkoutId, reference, outcome: "returned" })).toEqual(
      { status: "settled" },
    );
    reply.resolve();
    yield* Fiber.join(slow);
    const [refund] = [...merchant.issued.values()];
    expect(yield* checkout.balance(checkoutId)).toMatchObject({
      refunded: 800,
      attempts: [{ refundId: refund?.result.id, settled: null }],
    });
  }),
);
