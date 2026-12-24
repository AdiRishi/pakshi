import { expect, it } from "@effect/vitest";
import type { PaymentRequest } from "@pakshi/payment-service";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeCheckout, type CheckoutPaid } from "../../src/index.ts";
import { orderFor, shop } from "../basket.ts";
import { Merchant, RefundingMerchant } from "../merchant.ts";
import { buyer, map, membership, ready, recording, storefront } from "../storefront.ts";

const january = 1_735_689_600_000;
const february = 1_738_368_000_000;
const march = 1_740_787_200_000;

it.effect("a guest collects an offer under the terms they bought, after a release drops it", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, orders } = yield* storefront({
      tax: { mode: "exclusive", rates: { standard: 1000 } },
    });
    const { checkoutId } = yield* ready(checkout.start(map));
    expect(merchant.session(checkoutId).request).toMatchObject({
      title: "Printed map",
      amount: 550,
    });
    const later = makeCheckout({ ...options, offers: {}, tax: { mode: "inclusive", rates: {} } });
    merchant.pay(checkoutId);
    yield* later.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "placed",
      stockPending: false,
      amount: 550,
      terms: {
        delivery: { kind: "collection", label: "Clock tower" },
        subtotal: 500,
        tax: 50,
        taxMode: "exclusive",
        stockedBy: null,
        lines: [{ kind: "physical", title: "Printed map", quantity: 1, tax: 50, total: 550 }],
      },
    });
    yield* later.refund({ checkoutId, idempotencyKey: "refund", amount: 550 });
    yield* later.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "cancelled",
      refunded: 550,
      stockPending: false,
    });
  }),
);

it.effect("concurrent starts leave one payable session and a retry gets its original action", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, recipientId } = yield* storefront();
    const input = { ...recording, recipientId };
    const calls = Array.from({ length: 8 }, () => makeCheckout(options).start(input));
    const replies = yield* Effect.all(calls, { concurrency: "unbounded" });
    const result = yield* ready(checkout.start(input));
    expect(merchant.sessions.size).toBe(1);
    for (const reply of replies) {
      if (reply.status === "ready") expect(reply).toEqual(result);
      else expect(reply).toEqual({ status: "pending", checkoutId: result.checkoutId });
    }
  }),
);

it.effect("a scheduled sweep leaves a new purchase to the buyer who is opening it", () =>
  Effect.gen(function* () {
    const { merchant, options, recipientId } = yield* storefront();
    const run = yield* Effect.context().pipe(Effect.map(Effect.runPromiseWith));
    const reached = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let sweeps = 0;
    class Slow extends RefundingMerchant {
      override async start(request: PaymentRequest) {
        sweeps++;
        reached.resolve();
        await finish.promise;
        return merchant.start(request);
      }
    }
    const sweeper = makeCheckout({ ...options, provider: new Slow() });
    let sweep = Promise.resolve();
    // Saves the checkout, then holds the buyer until a sweep has finished or is asking the merchant.
    const prepare = (sql: string) => {
      const statement = options.db.prepare(sql);
      if (!sql.startsWith("INSERT INTO payments_checkouts")) return statement;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values) => {
        const insert = bind(...values);
        const save = insert.run.bind(insert);
        insert.run = async <T>() => {
          const saved = await save<T>();
          sweep = run(sweeper.drain());
          await Promise.race([reached.promise, sweep]);
          return saved;
        };
        return insert;
      };
      return statement;
    };
    const db = { prepare, batch: options.db.batch.bind(options.db) };
    const result = yield* makeCheckout({ ...options, db }).start({ ...recording, recipientId });
    finish.resolve();
    yield* Effect.promise(() => sweep);
    expect(result.status).toBe("ready");
    expect(sweeps).toBe(0);
    expect(merchant.sessions.size).toBe(1);
  }),
);

it.effect("a key names one purchase, and only its buyer can find it", () =>
  Effect.gen(function* () {
    const { checkout, customers, recipientId } = yield* storefront();
    const input = { ...recording, recipientId };
    const original = yield* ready(checkout.start(input));
    const stranger = { ...recording, buyer: "guest:other" };
    const { checkoutId } = original;
    expect(yield* checkout.status({ buyer: stranger.buyer, checkoutId })).toBeNull();
    expect(yield* checkout.recover(stranger)).toBeNull();
    expect(yield* checkout.cancel(stranger)).toBeNull();
    const other = yield* customers.resolve("someone-else");
    for (const change of [
      { offer: "beach" },
      { recipientId: other },
      { presentation: "embedded" as const },
    ])
      expect(yield* checkout.start({ ...input, ...change })).toEqual({ status: "conflict" });
    expect(yield* checkout.start(input)).toEqual(original);
    expect(yield* checkout.recover(recording)).toEqual(original);
    expect((yield* ready(checkout.start({ ...input, ...stranger }))).checkoutId).not.toBe(
      checkoutId,
    );
  }),
);

it.effect("an offer needs exactly the person it is for before a payment opens", () =>
  Effect.gen(function* () {
    const { checkout, merchant, recipientId } = yield* storefront();
    for (const input of [
      recording,
      membership,
      { ...recording, offer: "museum" },
      { ...recording, subscriberId: recipientId },
      { ...membership, recipientId },
      { ...map, recipientId },
      { ...recording, recipientId, agreementId: "pass" },
      { ...membership, subscriberId: recipientId, agreementId: "missing" },
    ])
      expect(yield* checkout.start(input)).toEqual({ status: "invalid" });
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("an offer sold beside a shop never touches the shop's stock", () =>
  Effect.gen(function* () {
    const { checkout, merchant, commerce, orders } = yield* shop();
    const { checkoutId } = yield* ready(checkout.start(map));
    merchant.pay(checkoutId);
    yield* checkout.drain();
    yield* checkout.refund({ checkoutId, idempotencyKey: "refund", amount: 500 });
    yield* checkout.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "cancelled",
      stockPending: false,
    });
    expect((yield* commerce.staff.overview()).stock).toMatchObject([{ onHand: 5, held: 0 }]);
  }),
);

it.effect("an offer the merchant can't charge for opens nothing", () =>
  Effect.gen(function* () {
    class Unsupported extends RefundingMerchant {
      override readonly capabilities = [];
    }
    const { checkout } = yield* storefront({ provider: new Unsupported() });
    expect(yield* checkout.start(map)).toEqual({ status: "unsupported" });
    expect(yield* checkout.recover(map)).toBeNull();
  }),
);

it.effect("staff can find what a signed-in customer bought, even if nobody receives access", () =>
  Effect.gen(function* () {
    const { checkout, customers } = yield* storefront();
    const customerId = yield* customers.resolve("alex");
    const { checkoutId } = yield* ready(checkout.start({ ...map, customerId }));
    yield* ready(checkout.start({ ...map, buyer: "guest:other" }));
    expect((yield* checkout.staff.list({ q: customerId })).items).toMatchObject([{ checkoutId }]);
  }),
);

it.effect("a paid sale waits for a module that was switched off, then completes", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, access, recipientId } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start({ ...recording, recipientId }));
    merchant.pay(checkoutId);
    yield* makeCheckout({ ...options, access: undefined }).drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: "paid",
      fulfilment: "pending",
    });
    yield* TestClock.adjust("1 minute");
    yield* checkout.drain();
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(true);
  }),
);

it.effect("a lost reply recovers the original session from its original merchant", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, recipientId } = yield* storefront();
    const input = { ...recording, recipientId, presentation: "embedded" } as const;
    merchant.loseReply = true;
    const pending = yield* checkout.start(input);
    if (pending.status !== "pending") throw new Error(pending.status);
    const { checkoutId } = pending;
    const original = merchant.session(checkoutId).current;
    if (original.status !== "open") throw new Error(original.status);
    merchant.unavailable = true;
    const next = new Merchant("new-merchant");
    const later = makeCheckout({
      ...options,
      returnOrigin: "https://redesign.example",
      provider: next,
      previousProviders: [merchant],
    });
    expect(yield* later.start(input)).toEqual(pending);
    expect(yield* later.recover(recording)).toEqual(pending);
    merchant.unavailable = false;
    expect(yield* later.recover(recording)).toEqual({
      status: "ready",
      checkoutId,
      action: original.action,
    });
    expect(merchant.sessions.size).toBe(1);
    expect(next.sessions.size).toBe(0);
  }),
);

it.effect("an expired purchase cannot reopen on a retry, and a new key can", () =>
  Effect.gen(function* () {
    const { checkout, merchant, recipientId } = yield* storefront();
    const input = { ...recording, recipientId };
    const { checkoutId } = yield* ready(checkout.start(input));
    merchant.close(checkoutId);
    expect(yield* checkout.start(input)).toEqual({ checkoutId, status: "expired" });
    expect(yield* checkout.start(input)).toEqual({ checkoutId, status: "expired" });
    const next = yield* ready(checkout.start({ ...input, idempotencyKey: "next" }));
    expect(next.checkoutId).not.toBe(checkoutId);
  }),
);

it.effect("a failed journal handoff leaves the listener access and retries the same event", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options, access, recipientId } = yield* storefront({
      enqueuePaid: () => Effect.fail("Queue unavailable"),
    });
    const { checkoutId } = yield* ready(checkout.start({ ...recording, recipientId }));
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(false);
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toEqual({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
      refunded: 0,
    });
    expect(yield* access.read.resources("kim")).toEqual(new Set(["harbour-loop"]));

    const delivered: CheckoutPaid[] = [];
    const resumed = makeCheckout({
      ...options,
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
        recipientId,
        resources: ["harbour-loop"],
        items: [{ offer: "audio", quantity: 1 }],
        amount: 800,
        currency: "GBP",
      },
    ]);
  }),
);

it.effect("a sale that was refunded is never announced as a purchase", () =>
  Effect.gen(function* () {
    const announced: string[] = [];
    let listening = false;
    const { checkout, merchant, recipientId } = yield* storefront({
      enqueuePaid: ({ checkoutId }) =>
        listening ? Effect.sync(() => void announced.push(checkoutId)) : Effect.fail("Not yet"),
    });
    const buy = Effect.fnUntraced(function* (idempotencyKey: string) {
      const input = { ...recording, recipientId, idempotencyKey };
      const { checkoutId } = yield* ready(checkout.start(input));
      merchant.pay(checkoutId);
      yield* checkout.webhook(merchant.notice(checkoutId));
      return { checkoutId, amount: 800, idempotencyKey: "refund" };
    });
    const undelivered = yield* buy("undelivered");
    yield* checkout.refund(undelivered);
    yield* checkout.drain();
    const waiting = yield* buy("waiting");
    yield* checkout.drain();
    yield* checkout.refund(waiting);
    const kept = yield* buy("kept");
    yield* checkout.drain();
    listening = true;
    yield* TestClock.adjust("1 minute");
    yield* checkout.drain();
    expect(announced).toEqual([kept.checkoutId]);
  }),
);

it.effect("a prepaid renewal extends only its own agreement and can be refunded alone", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant, access, customers, subscriptions, recipientId } =
      yield* storefront();
    const pass = { ...membership, subscriberId: recipientId };
    const first = yield* ready(checkout.start(pass));
    const single = yield* ready(checkout.start({ ...recording, recipientId }));
    yield* TestClock.adjust("20 minutes");
    expect(yield* checkout.start(pass)).toEqual(first);
    for (const { checkoutId } of [first, single]) {
      merchant.pay(checkoutId);
      yield* checkout.webhook(merchant.notice(checkoutId));
    }
    yield* checkout.drain();
    const agreementId = first.checkoutId;
    expect(yield* subscriptions.get(agreementId)).toMatchObject({
      status: "active",
      startsAt: january,
      endsAt: february,
    });
    expect(yield* access.read.resources("kim")).toEqual(new Set(["harbour-loop", "headland"]));

    const renewal = { ...pass, agreementId, idempotencyKey: "renewal" };
    const stranger = yield* customers.resolve("sally");
    expect(
      yield* checkout.start({ ...renewal, subscriberId: stranger, idempotencyKey: "stranger" }),
    ).toEqual({ status: "invalid" });
    const { checkoutId } = yield* ready(checkout.start(renewal));
    merchant.pay(checkoutId);
    yield* checkout.drain();
    yield* TestClock.setTime(february);
    expect(yield* subscriptions.list("kim")).toMatchObject([
      { status: "active", agreementId, startsAt: february, endsAt: march },
    ]);
    yield* checkout.refund({ checkoutId, amount: 1000, idempotencyKey: "credit" });
    yield* checkout.drain();
    expect(yield* access.read.has("kim", "headland")).toBe(true);
    yield* checkout.refund({ checkoutId, amount: 500, idempotencyKey: "final" });
    yield* checkout.drain();
    expect(yield* subscriptions.get(agreementId)).toMatchObject({ status: "refunded" });
    expect(yield* access.read.resources("kim")).toEqual(new Set(["harbour-loop"]));
  }),
);

it.effect("ending a pass honours a renewal already opened and refuses the next month", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant, access, subscriptions, recipientId } = yield* storefront();
    const pass = { ...membership, subscriberId: recipientId };
    const { checkoutId: agreementId } = yield* ready(checkout.start(pass));
    merchant.pay(agreementId);
    yield* checkout.drain();
    const renewal = { ...pass, agreementId, idempotencyKey: "renewal" };
    const payment = yield* ready(checkout.start(renewal));
    yield* TestClock.adjust("1 minute");
    yield* subscriptions.cancelAtPeriodEnd(agreementId);
    merchant.pay(payment.checkoutId);
    yield* checkout.drain();
    expect(yield* checkout.start(renewal)).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
    expect(yield* subscriptions.get(agreementId)).toMatchObject({
      renews: false,
      endsAt: february,
      paidThrough: march,
    });
    expect(yield* checkout.start({ ...renewal, idempotencyKey: "later" })).toEqual({
      status: "invalid",
    });
    yield* TestClock.setTime(february);
    expect(yield* access.read.has("kim", "headland")).toBe(true);
    yield* TestClock.setTime(march);
    expect(yield* access.read.has("kim", "headland")).toBe(false);
  }),
);

it.effect("two tabs cannot open separate charges for the same renewal period", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant, options, subscriptions, recipientId } = yield* storefront();
    const pass = { ...membership, subscriberId: recipientId };
    const { checkoutId: agreementId } = yield* ready(checkout.start(pass));
    merchant.pay(agreementId);
    yield* checkout.drain();
    const renew = (idempotencyKey: string) =>
      makeCheckout(options).start({ ...pass, agreementId, idempotencyKey });
    const results = yield* Effect.forEach(["left-tab", "right-tab"], renew, { concurrency: 2 });
    expect(results.map((result) => result.status).sort()).toEqual(["conflict", "ready"]);
    const open = results.find((result) => result.status === "ready");
    if (!open) throw new Error("No active renewal");
    expect(yield* renew("third-tab")).toEqual({ status: "conflict" });

    yield* checkout.cancel({ buyer, idempotencyKey: "left-tab" });
    yield* checkout.cancel({ buyer, idempotencyKey: "right-tab" });
    const active = yield* ready(renew("retry"));
    merchant.pay(active.checkoutId);
    yield* checkout.drain();
    yield* TestClock.setTime(february);
    expect(yield* subscriptions.get(agreementId)).toMatchObject({
      status: "active",
      startsAt: february,
      endsAt: march,
    });
    const { checkoutId } = active;
    yield* checkout.refund({ checkoutId, amount: 1500, idempotencyKey: "all" });
    yield* checkout.drain();
    yield* TestClock.setTime(january);
    expect((yield* renew("after-refund")).status).toBe("ready");
  }),
);

it.effect(
  "paying a cancelled renewal after its replacement can be refunded and adds no second period",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(january);
      const { checkout, merchant, subscriptions, recipientId } = yield* storefront();
      const pass = { ...membership, subscriberId: recipientId };
      const { checkoutId: agreementId } = yield* ready(checkout.start(pass));
      merchant.pay(agreementId);
      yield* checkout.drain();
      const renew = (idempotencyKey: string) =>
        ready(checkout.start({ ...pass, agreementId, idempotencyKey }));
      const first = yield* renew("first");
      yield* checkout.cancel({ buyer, idempotencyKey: "first" });
      const second = yield* renew("second");
      for (const { checkoutId } of [second, first]) {
        merchant.pay(checkoutId);
        yield* checkout.webhook(merchant.notice(checkoutId));
        yield* checkout.drain();
      }
      const { checkoutId } = first;
      expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
        status: "paid",
        fulfilment: "pending",
      });
      yield* checkout.refund({ checkoutId, amount: 1500, idempotencyKey: "extra" });
      yield* checkout.drain();
      yield* TestClock.setTime(february);
      expect(yield* subscriptions.get(agreementId)).toMatchObject({
        status: "active",
        startsAt: february,
        paidThrough: march,
      });
    }),
);

it.effect("delivering one buyer's purchase leaves other open checkouts alone", () =>
  Effect.gen(function* () {
    let reads = 0;
    class Counting extends RefundingMerchant {
      override read(request: PaymentRequest, sessionId: string) {
        reads++;
        return super.read(request, sessionId);
      }
    }
    const provider = new Counting();
    const { checkout, access, recipientId } = yield* storefront({ provider });
    yield* ready(checkout.start({ ...recording, recipientId, idempotencyKey: "someone-else" }));
    const { checkoutId } = yield* ready(checkout.start({ ...recording, recipientId }));
    provider.pay(checkoutId);
    yield* checkout.webhook(provider.notice(checkoutId));
    reads = 0;
    yield* checkout.deliver();
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(true);
    expect(reads).toBe(0);
  }),
);
