import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeCheckout, type CheckoutPaid } from "../../src/checkout.ts";
import { Merchant } from "../merchant.ts";
import { buyer, offers, ready, storefront } from "../storefront.ts";

const recording = { buyer, offer: "audio", idempotencyKey: "recording" };
const membership = { buyer, offer: "library", idempotencyKey: "membership" };
const map = { buyer, offer: "map", idempotencyKey: "map" };
const january = 1_735_689_600_000;
const february = 1_738_368_000_000;
const march = 1_740_787_200_000;

it.effect("a lost payment reply and a failed journal handoff leave the saved listener access", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const recipientId = yield* checkout.customers.resolve("kim");
    const input = { ...recording, recipientId, presentation: "embedded" } as const;
    merchant.loseReply = true;
    const started = yield* checkout.start(input);
    if (started.status !== "pending") throw new Error(started.status);
    const { checkoutId } = started;
    expect(yield* checkout.access.read.has("kim", "harbour-loop")).toBe(false);

    const replacement = new Merchant("new-account");
    const changed = {
      ...options,
      previousProviders: [merchant],
      provider: replacement,
      offers: {},
      returnOrigin: "https://redesign.example",
    };
    const later = makeCheckout({ ...changed, enqueuePaid: () => Effect.fail("Queue unavailable") });
    yield* later.initialize();
    expect(yield* later.start(input)).toMatchObject({
      checkoutId,
      status: "ready",
      action: { kind: "embedded" },
    });
    expect(yield* later.start({ ...input, recipientId: "another" })).toEqual({
      status: "conflict",
    });
    expect(yield* later.status({ checkoutId, buyer: "another" })).toBeNull();
    merchant.pay(checkoutId);
    const notice = merchant.notice(checkoutId);
    expect(yield* later.webhook(notice)).toBe(true);
    expect(yield* later.webhook(notice)).toBe(true);
    yield* later.drain();
    expect(yield* later.status({ buyer, checkoutId })).toEqual({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
      refunded: 0,
    });
    expect(yield* later.access.read.resources("kim")).toEqual(new Set(["harbour-loop"]));
    expect(yield* later.access.read.resources("alex")).toEqual(new Set());

    const delivered: CheckoutPaid[] = [];
    const resumed = makeCheckout({
      ...changed,
      enqueuePaid: (event) =>
        Effect.sync(() => {
          delivered.push(event);
        }),
    });
    yield* TestClock.adjust("1 minute");
    yield* resumed.drain();
    yield* resumed.drain();
    expect(delivered).toEqual([
      {
        checkoutId,
        buyer,
        offer: "audio",
        recipientId,
        resources: ["harbour-loop"],
        amount: 800,
        currency: "GBP",
      },
    ]);
    expect(merchant.sessions.size).toBe(1);
    expect(replacement.sessions.size).toBe(0);
  }),
);

it.effect(
  "a personal recording survives a partial refund and loses only its own fully refunded grant",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant } = yield* storefront();
      const recipientId = yield* checkout.customers.resolve("listener");
      const input = { ...recording, recipientId };
      const { checkoutId } = yield* ready(checkout.start(input));
      merchant.pay(checkoutId);
      yield* checkout.drain();
      yield* checkout.refund({ checkoutId, amount: 500, idempotencyKey: "partial" });
      yield* checkout.drain();
      expect(yield* checkout.access.read.has("listener", "harbour-loop")).toBe(true);
      const balance = { checkoutId, amount: 300, idempotencyKey: "balance" };
      expect(yield* checkout.refund(balance)).toEqual({ status: "succeeded", refunded: 800 });
      yield* checkout.drain();
      yield* checkout.webhook(merchant.notice(checkoutId));
      yield* checkout.drain();
      expect(yield* checkout.access.read.has("listener", "harbour-loop")).toBe(false);
    }),
);

it.effect(
  "a guest receives the original collection terms after D1 recovery and a release change",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant, options } = yield* storefront();
      const { checkoutId } = yield* ready(checkout.start(map));
      const restored = makeCheckout({ ...options, db: env.RESTORED, offers: {} });
      yield* restored.initialize();
      merchant.pay(checkoutId);
      expect(yield* restored.recover(map)).toMatchObject({ checkoutId, status: "paid" });
      yield* restored.drain();
      const order = yield* restored.orders.site.byCheckout({ checkoutId }, buyer);
      expect(order).toMatchObject({
        status: "placed",
        amount: 500,
        terms: {
          delivery: { kind: "collection", label: "Clock tower" },
          lines: [{ title: "Printed map", quantity: 1, unitPrice: 500, kind: "physical" }],
        },
      });
      expect(yield* restored.orders.site.byCheckout({ checkoutId }, "guest:other")).toBeNull();
      yield* restored.refund({ checkoutId, idempotencyKey: "refund", amount: 500 });
      yield* restored.drain();
      expect(yield* restored.orders.site.byCheckout({ checkoutId }, buyer)).toMatchObject({
        orderId: order?.orderId,
        status: "cancelled",
        refunded: 500,
      });
      expect((yield* restored.orders.staff.list()).items).toMatchObject([{ stockPending: false }]);
    }),
);

it.effect(
  "a prepaid renewal extends only its own agreement and can be refunded independently",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(january);
      const { checkout, options, merchant } = yield* storefront();
      const subscriberId = yield* checkout.customers.resolve("kim");
      const pass = { ...membership, subscriberId };
      const first = yield* ready(checkout.start(pass));
      const recordingOrder = yield* ready(
        checkout.start({ ...recording, recipientId: subscriberId }),
      );
      merchant.pay(recordingOrder.checkoutId);
      yield* TestClock.adjust("3 days");
      expect(yield* checkout.start(pass)).toEqual(first);
      const later = makeCheckout({ ...options, offers: {} });
      merchant.pay(first.checkoutId);
      yield* later.drain();
      const agreementId = first.checkoutId;
      expect(yield* later.subscriptions.get(agreementId)).toMatchObject({
        status: "active",
        startsAt: january,
        endsAt: february,
      });
      expect(yield* later.access.read.resources("kim")).toEqual(
        new Set(["harbour-loop", "headland"]),
      );

      const renewal = { ...pass, agreementId, idempotencyKey: "renewal" };
      const wrongCustomer = yield* checkout.customers.resolve("sally");
      expect(yield* checkout.start({ ...renewal, subscriberId: wrongCustomer })).toEqual({
        status: "invalid",
      });
      const { checkoutId } = yield* ready(checkout.start(renewal));
      merchant.pay(checkoutId);
      yield* TestClock.adjust("2 days");
      yield* later.drain();
      expect(yield* later.start(renewal)).toMatchObject({
        checkoutId,
        status: "paid",
        fulfilment: "fulfilled",
      });
      yield* TestClock.setTime(february);
      expect(yield* later.subscriptions.list("kim")).toMatchObject([
        { status: "active", agreementId, startsAt: february, endsAt: march },
      ]);
      yield* later.refund({ checkoutId, amount: 1000, idempotencyKey: "credit" });
      yield* later.drain();
      expect(yield* later.access.read.resources("kim")).toEqual(
        new Set(["harbour-loop", "headland"]),
      );
      yield* later.refund({ checkoutId, amount: 500, idempotencyKey: "final" });
      yield* later.drain();
      expect(yield* later.subscriptions.get(agreementId)).toMatchObject({ status: "refunded" });
      expect(yield* later.access.read.resources("kim")).toEqual(new Set(["harbour-loop"]));
    }),
);

it.effect("invalid fulfilment choices and calendar periods cannot open a payment", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const subscriberId = yield* checkout.customers.resolve("kim");
    for (const invalid of [
      recording,
      membership,
      { ...recording, subscriberId },
      { ...map, recipientId: subscriberId },
      { ...membership, subscriberId, agreementId: "missing" },
    ])
      expect(yield* checkout.start(invalid)).toEqual({ status: "invalid" });
    const { library } = offers;
    for (const change of [
      { periodMonths: 0 },
      { periodMonths: 0.75 },
      { periodMonths: Number.MAX_SAFE_INTEGER },
      { resources: [] },
      { resources: [" "] },
    ]) {
      const fulfilment = { ...library.fulfilment, ...change };
      const runtime = makeCheckout({ ...options, offers: { library: { ...library, fulfilment } } });
      expect(yield* runtime.start({ ...membership, subscriberId })).toEqual({ status: "invalid" });
    }
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("ending a pass honours a renewal already opened and refuses the next month", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant } = yield* storefront();
    const subscriberId = yield* checkout.customers.resolve("kim");
    const first = yield* ready(checkout.start({ ...membership, subscriberId }));
    const agreementId = first.checkoutId;
    merchant.pay(agreementId);
    yield* checkout.drain();
    const renewal = { ...membership, subscriberId, agreementId, idempotencyKey: "renewal" };
    const payment = yield* ready(checkout.start(renewal));
    yield* TestClock.adjust("1 minute");
    yield* checkout.subscriptions.cancelAtPeriodEnd(agreementId);
    merchant.pay(payment.checkoutId);
    yield* checkout.drain();
    expect(yield* checkout.start(renewal)).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
    expect(yield* checkout.subscriptions.get(agreementId)).toMatchObject({
      renews: false,
      endsAt: february,
      paidThrough: march,
    });
    expect(yield* checkout.start({ ...renewal, idempotencyKey: "later" })).toEqual({
      status: "invalid",
    });
    yield* TestClock.setTime(february);
    expect(yield* checkout.access.read.has("kim", "headland")).toBe(true);
    yield* TestClock.setTime(march);
    expect(yield* checkout.access.read.has("kim", "headland")).toBe(false);
  }),
);

it.effect("two tabs cannot open separate charges for the same renewal period", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant, options } = yield* storefront();
    const subscriberId = yield* checkout.customers.resolve("kim");
    const { checkoutId: agreementId } = yield* ready(
      checkout.start({ ...membership, subscriberId }),
    );
    merchant.pay(agreementId);
    yield* checkout.drain();
    const renewal = { buyer, offer: "library", agreementId, subscriberId };
    const results = yield* Effect.forEach(
      ["left-tab", "right-tab"],
      (idempotencyKey) => makeCheckout(options).start({ ...renewal, idempotencyKey }),
      { concurrency: 2 },
    );
    expect(results.map((result) => result.status).sort()).toEqual(["conflict", "ready"]);
    const open = results.find((result) => result.status === "ready");
    if (!open) throw new Error("No active renewal");
    const session = merchant.session(open.checkoutId);
    session.current = { ...session.current, status: "expired" };
    yield* checkout.drain();
    const active = yield* ready(checkout.start({ ...renewal, idempotencyKey: "retry" }));
    merchant.pay(active.checkoutId);
    yield* checkout.drain();
    yield* TestClock.setTime(february);
    expect(yield* checkout.subscriptions.get(agreementId)).toMatchObject({
      status: "active",
      startsAt: february,
      endsAt: march,
    });
  }),
);
