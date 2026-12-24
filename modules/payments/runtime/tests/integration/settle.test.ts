import { expect, it } from "@effect/vitest";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { basket, shop } from "../basket.ts";
import { access, buyer, ready, recording, storefront } from "../storefront.ts";

const day = 24 * 60 * 60 * 1000;

/** A refund of the whole sale that the provider went silent about a day ago. */
const silentRefund = Effect.gen(function* () {
  const { checkout, merchant, deploy } = yield* storefront();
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
  return { checkout, merchant, deploy, checkoutId, reference: item.reference };
});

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

it.effect.each([
  { outcome: "returned", status: "succeeded", refunded: 800, listens: false },
  { outcome: "kept", status: "failed", refunded: 0, listens: true },
] as const)("staff settle a refund by hand as $outcome", ({ outcome, status, refunded, listens }) =>
  Effect.gen(function* () {
    const { checkout, checkoutId, reference } = yield* silentRefund;
    expect((yield* checkout.get(checkoutId)).unanswered).toEqual([
      { kind: "refund", reference, amount: 800 },
    ]);
    expect(yield* checkout.problems()).toMatchObject([{ open: `/payments/${checkoutId}` }]);
    expect(yield* checkout.staff("settle", { checkoutId, reference, outcome })).toEqual({
      status: "settled",
    });
    yield* checkout.work();
    const { balance, unanswered } = yield* checkout.get(checkoutId);
    expect(unanswered).toEqual([]);
    expect(yield* checkout.problems()).toEqual([]);
    expect(balance).toMatchObject({
      refunded,
      unconfirmed: false,
      attempts: [{ status, settled: { by: "priya", at: 60 * 60 * 1000 + day } }],
    });
    expect(balance.nextKey === null).toBe(outcome === "returned");
    expect(yield* access.has("kim", "harbour-loop")).toBe(listens);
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
    expect(yield* access.has("kim", "harbour-loop")).toBe(false);
  }),
);

it.effect.each([
  { outcome: "kept", status: "succeeded", refunded: 800, listens: false },
  // A purchase that was reversed stays reversed, because the buyer is still owed the money.
  { outcome: "returned", status: "failed", refunded: 0, listens: false },
] as const)(
  "a provider that is connected again replaces what staff recorded as $outcome",
  ({ outcome, status, refunded, listens }) =>
    Effect.gen(function* () {
      const { checkout, merchant, deploy, checkoutId, reference } = yield* silentRefund;
      yield* checkout.staff("settle", { checkoutId, reference, outcome });
      yield* checkout.work();
      yield* deploy({ merchants: [new RefundingMerchant("acct_new", merchant.provider)] });
      const back = yield* deploy({ merchants: [merchant] });
      merchant.unavailable = false;
      merchant.reported = { status };
      yield* back.reconcile(checkoutId);
      yield* back.work();
      expect(yield* back.balance(checkoutId)).toMatchObject({
        refunded,
        applying: false,
        attempts: [{ status, settled: null }],
      });
      expect(yield* access.has("kim", "harbour-loop")).toBe(listens);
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

it.effect("a checkout that staff closed says nothing about them once it turns out to be paid", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.unavailable = true;
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    yield* TestClock.adjust("1 day");
    yield* checkout.staff("settle", { checkoutId, outcome: "unpaid" });
    expect(yield* checkout.get(checkoutId)).toMatchObject({ settled: { by: "priya" } });
    merchant.pay(checkoutId);
    merchant.unavailable = false;
    yield* checkout.reconcile(checkoutId);
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "paid", settled: null });
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      fulfilment: "fulfilled",
    });
  }),
);
