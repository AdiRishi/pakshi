import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makePayments } from "../../src/index.ts";
import { audio, Merchant, open, setup } from "../merchant.ts";

it.effect("concurrent starts leave one payable session and a retry gets its original action", () =>
  Effect.gen(function* () {
    const { merchant, payments, config } = yield* setup();
    const calls = Array.from({ length: 8 }, () => makePayments(config).start(audio));
    const replies = yield* Effect.all(calls, { concurrency: "unbounded" });
    const result = yield* open(payments);
    expect(merchant.sessions.size).toBe(1);
    for (const reply of replies) {
      if (reply.status === "ready") expect(reply).toEqual(result);
      else expect(reply).toEqual({ status: "pending", checkoutId: result.checkoutId });
    }
  }),
);

it.live("a scheduled sweep leaves a new purchase to the buyer who is opening it", () =>
  Effect.gen(function* () {
    const { config, merchant } = yield* setup();
    const reached = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const slow = new Merchant();
    slow.start = async (request) => {
      reached.resolve();
      await finish.promise;
      return merchant.start(request);
    };
    let sweep = Promise.resolve();
    const runSweep = yield* Effect.context().pipe(Effect.map(Effect.runPromiseWith));
    const prepare = (sql: string) => {
      const statement = env.DB.prepare(sql);
      if (!sql.startsWith("INSERT INTO payments_checkouts")) return statement;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values) => {
        const insert = bind(...values);
        const run = insert.run.bind(insert);
        insert.run = async <T>() => {
          const saved = await run<T>();
          sweep = runSweep(makePayments({ ...config, provider: slow }).drain());
          await Promise.race([reached.promise, sweep]);
          return saved;
        };
        return insert;
      };
      return statement;
    };
    const db = { prepare, batch: env.DB.batch.bind(env.DB) };
    const result = yield* makePayments({ ...config, db }).start(audio);
    finish.resolve();
    yield* Effect.promise(() => sweep);
    expect(result.status).toBe("ready");
  }),
);

it.effect("a buyer cannot switch terms or retrieve another buyer's checkout", () =>
  Effect.gen(function* () {
    const { payments } = yield* setup();
    const original = yield* open(payments);
    const buyer = "guest:other";
    expect(yield* payments.status({ buyer, checkoutId: original.checkoutId })).toBeNull();
    expect(yield* payments.recover({ buyer, idempotencyKey: audio.idempotencyKey })).toBeNull();
    for (const change of [
      { amount: 801 },
      { fulfilment: { ...audio.fulfilment, customerId: "someone-else" } },
      { fulfilment: { ...audio.fulfilment, resource: "other" } },
      { offer: "other" },
      { presentation: "embedded" as const },
      { returnUrl: "https://another.example" },
    ]) {
      expect(yield* payments.start({ ...audio, ...change })).toEqual({ status: "conflict" });
    }
    expect(
      yield* payments.start({
        ...audio,
        fulfilment: { resource: "harbour-loop", kind: "access", customerId: "kim" },
      }),
    ).toEqual(original);
    const other = yield* open(payments, { ...audio, buyer });
    expect(other.checkoutId).not.toBe(original.checkoutId);
  }),
);

it.effect(
  "only a supported currency and presentation with positive exact minor units can open",
  () =>
    Effect.gen(function* () {
      const { merchant, payments } = yield* setup();
      for (const amount of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        expect(yield* payments.start({ ...audio, amount })).toEqual({ status: "invalid" });
      }
      expect(yield* payments.start({ ...audio, currency: "USD" })).toEqual({
        status: "unsupported",
      });
      expect(
        yield* payments.start({ ...audio, fulfilment: { ...audio.fulfilment, customerId: " " } }),
      ).toEqual({ status: "invalid" });
      expect(merchant.sessions.size).toBe(0);
      const result = yield* open(payments, { ...audio, amount: Number.MAX_SAFE_INTEGER });
      expect(merchant.session(result.checkoutId).request.amount).toBe(9007199254740991);
    }),
);

it.effect(
  "an unavailable recovery bucket prevents provider contact and leaves a retryable checkout",
  () =>
    Effect.gen(function* () {
      const { merchant, config, payments } = yield* setup();
      const stopped = makePayments({
        ...config,
        attempts: {
          get: env.ATTEMPTS.get.bind(env.ATTEMPTS),
          put: async () => {
            throw new Error("R2 unavailable");
          },
        },
      });
      const result = yield* stopped.start(audio);
      expect(result.status).toBe("pending");
      expect(merchant.sessions.size).toBe(0);
      const resumed = yield* open(payments);
      expect(result).toEqual({ status: "pending", checkoutId: resumed.checkoutId });
      expect(merchant.sessions.size).toBe(1);
    }),
);

it.effect(
  "a lost reply survives a restore and retries recover the original session with its original merchant",
  () =>
    Effect.gen(function* () {
      const { merchant, config, payments } = yield* setup();
      merchant.loseReply = true;
      const pending = yield* payments.start(audio);
      if (pending.status !== "pending") throw new Error(pending.status);
      const { checkoutId } = pending;
      const original = merchant.session(checkoutId).current;
      if (original.status !== "open") throw new Error(original.status);
      merchant.unavailable = true;
      yield* TestClock.adjust("3 days");
      const next = new Merchant("new-merchant");
      const restored = makePayments({
        ...config,
        db: env.RESTORED,
        provider: next,
        previousProviders: [merchant],
      });
      yield* restored.initialize();
      expect(yield* restored.start({ ...audio, amount: 900 })).toEqual({ status: "conflict" });
      expect(yield* restored.start(audio)).toEqual(pending);
      expect(yield* restored.recover(audio)).toEqual(pending);
      merchant.unavailable = false;
      expect(yield* restored.recover(audio)).toEqual({
        status: "ready",
        checkoutId,
        action: original.action,
      });
      expect(merchant.sessions.size).toBe(1);
      expect(next.sessions.size).toBe(0);
    }),
);

it.effect(
  "an expired session cannot reopen on a retry and a deliberate new purchase can proceed",
  () =>
    Effect.gen(function* () {
      const { merchant, payments } = yield* setup();
      const { checkoutId } = yield* open(payments);
      const session = merchant.session(checkoutId);
      session.current = { ...session.current, status: "expired" };
      expect(yield* payments.start(audio)).toEqual({ checkoutId, status: "expired" });
      const next = yield* open(payments, { ...audio, idempotencyKey: "next" });
      expect(next.checkoutId).not.toBe(checkoutId);
    }),
);

it.effect(
  "a writer paused before its R2 copy cannot overwrite a later reservation after a restore",
  () =>
    Effect.gen(function* () {
      const { merchant, config, payments } = yield* setup();
      const paused = makePayments({
        ...config,
        attempts: {
          get: env.ATTEMPTS.get.bind(env.ATTEMPTS),
          put: async () => {
            throw new Error("Writes paused");
          },
        },
      });
      const earlier = yield* paused.start(audio);
      expect(earlier.status).toBe("pending");
      const restored = makePayments({ ...config, db: env.RESTORED });
      yield* restored.initialize();
      const current = yield* open(restored);
      expect(yield* payments.start(audio)).toEqual(earlier);
      expect(yield* restored.recover(audio)).toEqual(current);
      expect(merchant.sessions.size).toBe(1);
    }),
);

it.effect(
  "a partial restore reads the archived session even after the provider forgets the purchase key",
  () =>
    Effect.gen(function* () {
      const { merchant, config, payments } = yield* setup();
      merchant.loseReply = true;
      const original = yield* payments.start(audio);
      if (original.status !== "pending") throw new Error(original.status);
      const newer = makePayments({ ...config, db: env.RESTORED });
      yield* newer.initialize();
      const recovered = yield* newer.recover(audio);
      expect(recovered?.status).toBe("ready");
      merchant.recoverable = false;
      expect(yield* payments.recover(audio)).toEqual(recovered);
      expect(merchant.sessions.size).toBe(1);
    }),
);
