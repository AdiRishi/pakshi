import { expect, it } from "@effect/vitest";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { basket, shop } from "../basket.ts";
import { access, ready, recording, storefront } from "../storefront.ts";

const day = 24 * 60 * 60 * 1000;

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

    yield* TestClock.adjust("1 day");
    yield* checkout.drain();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ unanswered: [{ kind: "payment" }] });
    expect((yield* Effect.flip(deploy({ merchants: [next] }))).message).toContain(
      "If the provider has not answered for a day, settle it by hand in Studio, under Payments.",
    );
    expect(yield* checkout.staff("settle", unpaid)).toEqual({ status: "settled" });
    expect(yield* checkout.get(checkoutId)).toMatchObject({
      status: "expired",
      settled: { by: "priya", at: 25 * 60 * 60 * 1000 },
      unanswered: [],
    });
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

it.effect.each([
  { outcome: "returned", status: "succeeded", refunded: 800, listens: false },
  { outcome: "kept", status: "failed", refunded: 0, listens: true },
] as const)("staff settle a refund by hand as $outcome", ({ outcome, status, refunded, listens }) =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.work();
    merchant.nextStatus = "pending";
    yield* checkout.refund({ checkoutId, idempotencyKey: "sorry", amount: 800 });
    merchant.unavailable = true;
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    yield* TestClock.adjust("1 day");
    yield* checkout.drain();
    const [item] = (yield* checkout.get(checkoutId)).unanswered;
    if (item?.kind !== "refund") throw new Error("Nothing to settle");
    expect(item).toMatchObject({ kind: "refund", amount: 800 });
    const { reference } = item;
    expect(yield* checkout.staff("settle", { checkoutId, reference, outcome })).toEqual({
      status: "settled",
    });
    yield* checkout.work();
    const { balance, unanswered } = yield* checkout.get(checkoutId);
    expect(unanswered).toEqual([]);
    expect(balance).toMatchObject({
      refunded,
      unconfirmed: false,
      attempts: [{ status, settled: { by: "priya", at: 60 * 60 * 1000 + day } }],
    });
    expect(balance.nextKey === null).toBe(outcome === "returned");
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(listens);
    expect(yield* checkout.staff("settle", { checkoutId, reference, outcome })).toEqual({
      status: "conflict",
    });
  }),
);

it.effect("staff settle a dispute that nobody will hear about again", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    const dispute = { id: "dp_1", kind: "dispute", amount: 800, status: "pending" } as const;
    yield* checkout.webhook(merchant.reverse(checkoutId, dispute));
    yield* checkout.work();
    merchant.unavailable = true;
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    yield* TestClock.adjust("1 day");
    yield* checkout.drain();
    const [item] = (yield* checkout.get(checkoutId)).unanswered;
    if (item?.kind !== "dispute") throw new Error("Nothing to settle");
    const lost = { checkoutId, reference: item.reference, outcome: "returned" } as const;
    expect(yield* checkout.staff("settle", lost)).toEqual({ status: "settled" });
    yield* checkout.work();
    expect(yield* checkout.balance(checkoutId)).toMatchObject({ full: true, disputed: false });
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(false);
  }),
);
