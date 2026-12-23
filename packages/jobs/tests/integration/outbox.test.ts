import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import {
  defineHandler,
  type Delivery,
  type Handler,
  InvalidJobsConfig,
  makeJobs,
} from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const event = {
  handler: "checkout.paid",
  version: 1,
  key: "purchase-100",
  payload: { checkout: "private-reference" },
};
const schema = Schema.Struct({ checkout: Schema.NonEmptyString });
type Payment = Delivery<typeof schema.Type>;

function payment(run: (delivery: Payment) => Effect.Effect<void, string>, version = 1) {
  return defineHandler({ name: event.handler, version, schema, run });
}

function runtime(handlers: readonly Handler[], revision = "build-1", environmentId = "walks") {
  return makeJobs({ db: env.DB, environmentId, revision, handlers, preview: false });
}

const activate = Effect.fnUntraced(function* (handlers: readonly Handler[]) {
  const jobs = runtime(handlers);
  yield* jobs.initialize();
  yield* jobs.configure();
  return jobs;
});

it.effect("only purchases made while subscribed reach a site's paid handler", () =>
  Effect.gen(function* () {
    const sales = yield* activate([]);
    yield* sales.emit(event);
    const handler = yield* activate([payment(() => Effect.void)]);
    const next = { ...event, key: "purchase-101" };
    yield* sales.emit(next);
    yield* sales.emit(next);
    yield* handler.drain();
    expect(yield* handler.list()).toMatchObject([{ status: "sent" }]);
  }),
);

it.effect(
  "a transaction either records the purchase and its delivery or leaves both retryable",
  () =>
    Effect.gen(function* () {
      const jobs = yield* activate([payment(() => Effect.void)]);
      const db = env.DB;
      yield* Effect.promise(() => db.prepare("CREATE TABLE purchases (id TEXT PRIMARY KEY)").run());
      const save = db.prepare("INSERT INTO purchases VALUES ('purchase-100')");
      const delivery = jobs.prepare(event, { onlyIfChanged: true });
      const aborted = yield* Effect.exit(Effect.promise(() => db.batch([save, delivery, save])));
      expect(Exit.isFailure(aborted)).toBe(true);
      expect(yield* jobs.list()).toEqual([]);

      yield* Effect.promise(() =>
        db.batch([
          save,
          delivery,
          db.prepare("INSERT OR IGNORE INTO purchases VALUES ('purchase-100')"),
          jobs.prepare({ ...event, key: "duplicate" }, { onlyIfChanged: true }),
        ]),
      );
      expect(yield* jobs.list()).toMatchObject([{ status: "pending", attempts: 0 }]);
    }),
);

it.effect(
  "a replay after restart delivers the first payload once, even across a version change",
  () =>
    Effect.gen(function* () {
      const receipts: Payment[] = [];
      const handler = payment((delivery) =>
        Effect.sync(() => {
          receipts.push(delivery);
        }),
      );
      const jobs = yield* activate([handler]);
      expect(yield* jobs.enqueue(event)).toBe(true);
      const restarted = runtime([handler]);
      expect(
        yield* restarted.enqueue({ ...event, version: 2, payload: { checkout: "replacement" } }),
      ).toBe(false);
      yield* Effect.all([jobs.drain(), restarted.drain()], { concurrency: "unbounded" });
      expect(receipts).toEqual([
        { deliveryId: expect.stringMatching(/\S/u), attempt: 1, payload: event.payload },
      ]);
      expect(yield* jobs.enqueue(event)).toBe(false);
      expect(yield* jobs.list()).toMatchObject([{ status: "sent", attempts: 1 }]);
    }),
);

it.effect("only a compatible live release can take paused work in its own environment", () =>
  Effect.gen(function* () {
    const old = yield* activate([payment(() => Effect.fail("old release"))]);
    yield* old.enqueue(event);
    const removed = runtime([], "build-2");
    yield* removed.configure();
    yield* old.drain();
    expect(yield* removed.list({ status: "paused" })).toMatchObject([{ version: 1, attempts: 0 }]);

    const incompatible = runtime([payment(() => Effect.void, 2)], "build-3");
    yield* incompatible.configure();
    yield* incompatible.drain();
    expect(yield* incompatible.list()).toMatchObject([{ status: "paused", attempts: 0 }]);

    const other = runtime([payment(() => Effect.void)], "build-1", "another-site");
    yield* other.configure();
    expect(yield* other.enqueue(event)).toBe(true);
    yield* other.drain();
    expect(yield* other.list()).toMatchObject([{ status: "sent" }]);

    const fixed = runtime([payment(() => Effect.void), payment(() => Effect.void, 2)], "build-4");
    yield* fixed.configure();
    yield* old.drain();
    expect(yield* fixed.list()).toMatchObject([{ status: "pending", attempts: 0 }]);
    yield* fixed.drain();
    expect(yield* fixed.list()).toMatchObject([{ status: "sent", attempts: 1 }]);
  }),
);

it.effect("an ambiguous handler registry leaves the active release intact", () =>
  Effect.gen(function* () {
    const handler = payment(() => Effect.void);
    const jobs = yield* activate([handler]);
    yield* jobs.enqueue(event);
    const invalid = runtime([handler, handler], "build-2");
    expect(yield* Effect.flip(invalid.configure())).toBeInstanceOf(InvalidJobsConfig);
    yield* jobs.drain();
    expect(yield* jobs.list()).toMatchObject([{ status: "sent" }]);
  }),
);

it.effect("a paused subscriber cannot block another handler for the same event key", () =>
  Effect.gen(function* () {
    const jobs = yield* activate([payment(() => Effect.void)]);
    yield* jobs.enqueue({ ...event, handler: "create-journal" });
    yield* jobs.enqueue(event);
    yield* jobs.drain();
    const [sent] = yield* jobs.list({ status: "sent" });
    if (!sent) throw new Error("Missing paid event");
    expect(sent.handler).toBe(event.handler);
    expect(yield* jobs.list({ before: sent.deliveryId })).toMatchObject([
      { handler: "create-journal", status: "paused", attempts: 0 },
    ]);
  }),
);

it.effect(
  "invalid events and handler failures have distinct diagnostics with no private data",
  () =>
    Effect.gen(function* () {
      const accepted: string[] = [];
      const jobs = yield* activate([
        payment(({ payload }) => {
          accepted.push(payload.checkout);
          throw new Error("received a private-reference");
        }),
      ]);
      yield* jobs.enqueue({ ...event, key: "malformed", payload: { checkout: 42 } });
      yield* jobs.enqueue(event);
      yield* jobs.drain();

      expect(accepted).toEqual(["private-reference"]);
      const rows = yield* jobs.list();
      expect(rows).toMatchObject([
        { status: "pending", error: "Handler failed" },
        { status: "pending", error: "Invalid event payload" },
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/private-reference|malformed|purchase-100/u);
    }),
);

it.effect("a lost reply recovers by lease with the same delivery ID", () =>
  Effect.gen(function* () {
    const receipts: Payment[] = [];
    const jobs = yield* activate([
      payment((delivery) => {
        receipts.push(delivery);
        return Effect.interrupt;
      }),
    ]);
    yield* jobs.enqueue(event);
    yield* Effect.exit(jobs.drain());
    const restarted = runtime([
      payment((delivery) =>
        Effect.sync(() => {
          receipts.push(delivery);
        }),
      ),
    ]);
    yield* TestClock.adjust("30 seconds");
    yield* restarted.drain();
    expect(yield* restarted.list()).toMatchObject([{ status: "pending", attempts: 1 }]);
    yield* TestClock.adjust("30 seconds");
    yield* restarted.drain();
    expect(receipts).toMatchObject([
      { attempt: 1, deliveryId: expect.stringMatching(/\S/u) },
      { attempt: 2, deliveryId: receipts[0]?.deliveryId },
    ]);
    expect(yield* restarted.list()).toMatchObject([{ status: "sent", attempts: 2 }]);
  }),
);

it.effect("backoff ends in a dead letter that staff can retry only once", () =>
  Effect.gen(function* () {
    const jobs = yield* activate([payment(() => Effect.fail("private-reference"))]);
    yield* jobs.enqueue(event);
    yield* jobs.drain();
    const [initial] = yield* jobs.list();
    if (!initial) throw new Error("Missing delivery");
    const { deliveryId } = initial;
    expect(yield* jobs.retry(deliveryId, "duty")).toBe(false);
    yield* TestClock.adjust("59 seconds");
    yield* jobs.drain();
    expect(yield* jobs.list()).toMatchObject([{ attempts: 1, dueAt: 60_000 }]);

    for (const delay of ["1 second", "5 minutes", "30 minutes", "2 hours", "8 hours"] as const) {
      yield* TestClock.adjust(delay);
      yield* jobs.drain();
    }
    yield* TestClock.adjust("1 day");
    yield* jobs.drain();
    expect(yield* jobs.list({ status: "failed" })).toMatchObject([
      { deliveryId, attempts: 6, status: "failed", error: "Handler failed", dueAt: null },
    ]);

    const recovered: Payment[] = [];
    const fixed = runtime(
      [
        payment((delivery) =>
          Effect.sync(() => {
            recovered.push(delivery);
          }),
        ),
      ],
      "build-2",
    );
    yield* fixed.configure();
    expect(yield* jobs.retry(deliveryId, "stale")).toBe(false);
    const retries = yield* Effect.all(
      [fixed.retry(deliveryId, "duty"), fixed.retry(deliveryId, "manager")],
      { concurrency: "unbounded" },
    );
    expect(retries).toEqual(expect.arrayContaining([false, true]));
    yield* fixed.drain();
    expect(recovered).toEqual([{ deliveryId, attempt: 7, payload: event.payload }]);
    expect(yield* fixed.list()).toMatchObject([{ attempts: 7, status: "sent", error: null }]);
    expect(yield* fixed.retry(deliveryId, "duty")).toBe(false);
  }),
);

it.effect("a crash on the final attempt also leaves a recoverable dead letter", () =>
  Effect.gen(function* () {
    const jobs = yield* activate([payment(() => Effect.interrupt)]);
    yield* jobs.enqueue(event);
    for (const delay of [
      "1 minute",
      "5 minutes",
      "30 minutes",
      "2 hours",
      "8 hours",
      "30 seconds",
    ] as const) {
      yield* Effect.exit(jobs.drain());
      yield* TestClock.adjust(delay);
    }
    const restarted = runtime([payment(() => Effect.void)]);
    yield* restarted.drain();
    expect(yield* restarted.list()).toMatchObject([
      { status: "failed", attempts: 6, error: "Provider did not reply" },
    ]);
  }),
);

it.effect("a busy queue yields to the next turn before claiming the rest", () =>
  Effect.gen(function* () {
    const jobs = yield* activate([payment(() => Effect.void)]);
    yield* Effect.promise(() =>
      env.DB.batch(
        Array.from({ length: 12 }, (_, i) => jobs.prepare({ ...event, key: String(i) })),
      ),
    );
    expect(yield* jobs.drain()).toEqual({ processed: 10, more: true });
    expect(yield* jobs.list({ status: "pending" })).toHaveLength(2);
    expect(yield* jobs.drain()).toEqual({ processed: 2, more: false });
    expect(yield* jobs.list({ status: "sent" })).toHaveLength(12);
  }),
);

it.effect("a handler that never replies cannot hold up the rest of the queue", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const jobs = yield* activate([
      payment(() => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)),
    ]);
    yield* jobs.enqueue(event);
    yield* jobs.enqueue({ ...event, key: "another" });
    const turn = yield* Effect.forkChild(jobs.drain());
    yield* Deferred.await(started);
    yield* TestClock.adjust("5 seconds");
    expect(yield* Fiber.join(turn)).toEqual({ processed: 1, more: true });
    expect(yield* jobs.list()).toMatchObject([
      { status: "pending", attempts: 0 },
      { status: "pending", attempts: 1, error: "Handler timed out" },
    ]);
  }),
);
