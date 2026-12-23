import { expect, it } from "@effect/vitest";
import type { PaymentRequest } from "@pakshi/payment-service";
import { env } from "cloudflare:workers";
import { Effect, Fiber } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makePayments } from "../../src/index.ts";
import { audio, Merchant, open, setup } from "../merchant.ts";

it.effect(
  "only the recorded merchant can verify a late notice and fulfil the saved recipient after a restore",
  () =>
    Effect.gen(function* () {
      const { merchant, payments, grants, config } = yield* setup();
      const { checkoutId } = yield* open(payments);
      const current = new Merchant("second");
      const restored = makePayments({
        ...config,
        db: env.RESTORED,
        provider: current,
        previousProviders: [merchant],
      });
      yield* restored.initialize();
      yield* TestClock.adjust("36 hours");
      merchant.pay(checkoutId, "charge-1");
      const notice = merchant.notice(checkoutId);
      expect(yield* restored.webhook({ ...notice, body: notice.body.trim() })).toBe(false);
      expect(yield* restored.webhook({ ...notice, headers: new Headers() })).toBe(false);
      expect(
        yield* restored.webhook(
          current.notice(checkoutId, merchant.session(checkoutId).current.id),
        ),
      ).toBe(false);
      expect(yield* restored.webhook(merchant.notice(checkoutId, "other-session"))).toBe(false);
      expect(yield* restored.webhook(notice)).toBe(true);
      const buyer = { checkoutId, buyer: audio.buyer };
      expect(yield* restored.status(buyer)).toEqual({
        checkoutId,
        status: "paid",
        fulfilment: "pending",
        refunded: 0,
      });
      expect(grants.size).toBe(0);
      const restarted = makePayments({ ...config, db: env.RESTORED });
      yield* Effect.all([restored.drain(), restarted.drain()], { concurrency: "unbounded" });
      expect(grants.get(checkoutId)).toEqual({
        checkoutId,
        createdAt: 0,
        paymentId: "charge-1",
        buyer: "user:alex",
        offer: "harbour-audio",
        amount: 800,
        currency: "GBP",
        fulfilment: { kind: "access", customerId: "kim", resource: "harbour-loop" },
      });
      const session = merchant.session(checkoutId);
      session.current = { ...session.current, status: "pending" };
      expect(yield* restarted.webhook(notice)).toBe(true);
      expect(yield* restarted.webhook(merchant.notice(checkoutId))).toBe(true);
      expect(yield* restarted.start(audio)).toEqual({
        checkoutId,
        status: "paid",
        fulfilment: "fulfilled",
        refunded: 0,
      });
      expect(current.sessions.size).toBe(0);
    }),
);

it.effect(
  "signed notices, reconciliation and buyer status all reject charges with mismatched references or money",
  () =>
    Effect.gen(function* () {
      const { merchant, payments, grants } = yield* setup();
      const { checkoutId } = yield* open(payments);
      merchant.pay(checkoutId);
      const session = merchant.session(checkoutId);
      const paid = session.current;
      const notice = merchant.notice(checkoutId);
      for (const change of [
        { amount: 799 },
        { currency: "EUR" },
        { checkoutId: "different" },
        { id: "wrong-session" },
      ]) {
        session.current = { ...paid, ...change };
        expect(yield* payments.webhook(notice)).toBe(false);
        expect(yield* payments.status({ checkoutId, buyer: audio.buyer })).toEqual({
          checkoutId,
          status: "pending",
        });
        yield* payments.drain();
        expect(grants.size).toBe(0);
      }
      session.current = paid;
      expect(yield* payments.webhook(notice)).toBe(true);
      yield* payments.drain();
      expect(grants.get(checkoutId)?.fulfilment).toEqual(audio.fulfilment);
    }),
);

it.effect("a lost reply to fulfilment leaves the purchase paid and retries the same grant", () =>
  Effect.gen(function* () {
    const { merchant, payments, grants, config } = yield* setup();
    const { checkoutId } = yield* open(payments);
    merchant.pay(checkoutId);
    const interrupted = makePayments({
      ...config,
      fulfil: (purchase) =>
        Effect.andThen(config.fulfil(purchase), Effect.fail("Lost acknowledgement")),
    });
    yield* interrupted.drain();
    expect(yield* payments.recover(audio)).toEqual({
      checkoutId,
      status: "paid",
      fulfilment: "pending",
      refunded: 0,
    });
    expect(grants.get(checkoutId)?.buyer).toBe("user:alex");
    yield* TestClock.adjust("1 minute");
    yield* payments.drain();
    expect(yield* payments.recover(audio)).toEqual({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
      refunded: 0,
    });
    expect([...grants.keys()]).toEqual([checkoutId]);
    expect(merchant.sessions.size).toBe(1);
  }),
);

it.effect(
  "reconciliation fulfils a paid pass and a guest order without a browser return or webhook",
  () =>
    Effect.gen(function* () {
      const { merchant, grants, payments } = yield* setup();
      const period = {
        kind: "pass",
        customerId: "kim",
        plan: "library",
        startsAt: 100,
        endsAt: 200,
      } as const;
      expect(yield* payments.start({ ...audio, fulfilment: { ...period, endsAt: 100 } })).toEqual({
        status: "invalid",
      });
      const pass = yield* open(payments, {
        ...audio,
        offer: "library",
        fulfilment: period,
        presentation: "embedded",
      });
      expect(pass.action.kind).toBe("embedded");
      const order = yield* open(payments, {
        ...audio,
        buyer: "guest:logan",
        offer: "map",
        fulfilment: { kind: "order", reference: "cart-9" },
      });
      merchant.pay(pass.checkoutId);
      merchant.pay(order.checkoutId);
      yield* payments.drain();
      expect(grants.get(pass.checkoutId)?.fulfilment).toEqual(period);
      expect(grants.get(order.checkoutId)).toMatchObject({
        buyer: "guest:logan",
        fulfilment: { kind: "order", reference: "cart-9" },
      });
    }),
);

it.effect("one verified charge cannot satisfy two checkouts on the same account", () =>
  Effect.gen(function* () {
    const { merchant, payments, grants, config } = yield* setup();
    const first = yield* open(payments);
    const other = { ...audio, idempotencyKey: "another" };
    const second = yield* open(payments, other);
    merchant.pay(first.checkoutId, "charge-1");
    merchant.pay(second.checkoutId, "charge-1");
    expect(yield* payments.webhook(merchant.notice(first.checkoutId))).toBe(true);
    expect(yield* payments.webhook(merchant.notice(second.checkoutId))).toBe(false);
    yield* payments.drain();
    expect([...grants.keys()]).toEqual([first.checkoutId]);
    expect(yield* payments.status({ checkoutId: second.checkoutId, buyer: audio.buyer })).toEqual({
      checkoutId: second.checkoutId,
      status: "pending",
    });
    const restored = makePayments({ ...config, db: env.RESTORED });
    yield* restored.initialize();
    expect(yield* restored.recover(other)).toEqual({
      checkoutId: second.checkoutId,
      status: "pending",
    });
    expect(yield* restored.recover(audio)).toMatchObject({
      checkoutId: first.checkoutId,
      status: "paid",
    });
    yield* restored.drain();
    expect([...grants.keys()]).toEqual([first.checkoutId]);
  }),
);

it.effect("a restored checkout with a verified payment never exposes an older open session", () =>
  Effect.gen(function* () {
    const { merchant, payments, config } = yield* setup();
    const { checkoutId } = yield* open(payments);
    const session = merchant.session(checkoutId);
    const old = session.current;
    merchant.pay(checkoutId, "original");
    expect(yield* payments.webhook(merchant.notice(checkoutId))).toBe(true);
    const restored = makePayments({ ...config, db: env.RESTORED });
    yield* restored.initialize();
    session.current = old;
    expect(yield* restored.recover(audio)).toEqual({ status: "pending", checkoutId });
    merchant.pay(checkoutId, "unrelated");
    expect(yield* restored.recover(audio)).toEqual({ status: "pending", checkoutId });
    merchant.pay(checkoutId, "original");
    expect(yield* restored.recover(audio)).toMatchObject({ status: "paid", checkoutId });
  }),
);

it.effect(
  "a charge arriving while checkout opens wins over the delayed response and is recoverable independently",
  () =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<string>();
      const resume = Promise.withResolvers<void>();
      class SlowMerchant extends Merchant {
        override async start(request: PaymentRequest) {
          const response = await super.start(request);
          started.resolve(request.checkoutId);
          await resume.promise;
          return response;
        }
      }
      const provider = new SlowMerchant();
      const { payments, config, grants } = yield* setup({ provider });
      const opening = yield* Effect.forkChild(payments.start(audio));
      const checkoutId = yield* Effect.promise(() => started.promise);
      const restored = makePayments({ ...config, db: env.RESTORED });
      yield* restored.initialize();
      expect(yield* restored.recover(audio)).toMatchObject({ status: "ready", checkoutId });
      provider.pay(checkoutId, "while-opening");
      const event = provider.notice(checkoutId);
      const notices = yield* Effect.all([payments.webhook(event), payments.webhook(event)], {
        concurrency: "unbounded",
      });
      expect(notices).toEqual([true, true]);
      resume.resolve();
      expect(yield* Fiber.join(opening)).toMatchObject({ status: "paid", checkoutId });
      yield* payments.drain();
      expect(grants.get(checkoutId)?.paymentId).toBe("while-opening");
      expect(provider.sessions.size).toBe(1);
    }),
);

it.effect("the same provider payment ID on two merchant accounts identifies separate charges", () =>
  Effect.gen(function* () {
    const { merchant, payments, grants, config } = yield* setup();
    const next = new Merchant("other-account");
    const switched = makePayments({ ...config, provider: next, previousProviders: [merchant] });
    const first = yield* open(payments);
    const second = yield* open(switched, { ...audio, idempotencyKey: "after-switch" });
    merchant.pay(first.checkoutId, "charge-1");
    next.pay(second.checkoutId, "charge-1");
    expect(yield* switched.webhook(merchant.notice(first.checkoutId))).toBe(true);
    expect(yield* switched.webhook(next.notice(second.checkoutId))).toBe(true);
    yield* switched.drain();
    expect(new Set(grants.keys())).toEqual(new Set([first.checkoutId, second.checkoutId]));
  }),
);
