import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  deliveryHistory,
  makeDelivery,
  type DeliveryProvider,
  type Message,
} from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const message = { receipt: "W-104", form: "group-enquiry", destination: "bookings" };
const submissions = "CREATE TABLE forms_submissions (receipt TEXT PRIMARY KEY) STRICT";

it.effect("only the saved receipt gets a webhook even when another write intervenes", () =>
  Effect.gen(function* () {
    const db = env.DB;
    const email = makeDelivery(db, "email", { send: () => Effect.void });
    const webhook = makeDelivery(db, "webhook", { send: () => Effect.void });
    const history = deliveryHistory(db, "webhook");
    expect(yield* history.status(message.receipt)).toBeNull();
    yield* email.initialize();
    yield* webhook.initialize();
    yield* Effect.promise(() =>
      db.batch([
        db.prepare(submissions),
        db.prepare("INSERT INTO forms_submissions VALUES ('W-104')"),
        email.enqueue({ ...message, destination: "duty" }),
        webhook.enqueue({ ...message, receipt: "W-105" }),
        webhook.enqueue(message),
      ]),
    );

    yield* webhook.drain();
    expect(yield* history.status("W-105")).toBeNull();
    expect(yield* history.status(message.receipt)).toEqual({
      status: "sent",
      attempts: 1,
      error: null,
    });
    expect(yield* email.status(message.receipt)).toMatchObject({ status: "pending", attempts: 0 });
  }),
);

const queue = Effect.fnUntraced(function* (provider: DeliveryProvider) {
  const webhook = makeDelivery(env.DB, "webhook", provider);
  yield* webhook.initialize();
  yield* Effect.promise(() =>
    env.DB.batch([
      env.DB.prepare(submissions),
      env.DB.prepare("INSERT INTO forms_submissions VALUES ('W-104')"),
      webhook.enqueue(message),
    ]),
  );
  return webhook;
});

it.effect("a webhook retry after a lost reply uses the same delivery ID", () =>
  Effect.gen(function* () {
    const received = new Map<string, Message>();
    const accept: DeliveryProvider["send"] = (delivery) =>
      Effect.sync(() => {
        received.set(delivery.deliveryId, delivery);
      });
    const webhook = yield* queue({
      send: (delivery) => Effect.andThen(accept(delivery), Effect.interrupt),
    });
    yield* Effect.exit(webhook.drain());
    const restarted = makeDelivery(env.DB, "webhook", { send: accept });
    yield* TestClock.adjust("30 seconds");
    yield* restarted.drain();
    expect(yield* restarted.status(message.receipt)).toMatchObject({
      status: "pending",
      attempts: 1,
    });
    yield* TestClock.adjust("30 seconds");
    yield* restarted.drain();
    expect(yield* restarted.status(message.receipt)).toMatchObject({ status: "sent", attempts: 2 });
    expect([...received.values()]).toEqual([
      { ...message, deliveryId: expect.stringMatching(/\S/u) },
    ]);
  }),
);

it.effect("webhooks back off for hours and preserve the delivery ID on a staff retry", () =>
  Effect.gen(function* () {
    const deliveries = new Set<string>();
    const webhook = yield* queue({
      send: ({ deliveryId }) => {
        deliveries.add(deliveryId);
        return Effect.fail("Service unavailable");
      },
    });
    yield* webhook.drain();
    for (const delay of ["1 minute", "5 minutes", "30 minutes", "2 hours"] as const) {
      yield* TestClock.adjust(delay);
      yield* webhook.drain();
    }
    yield* TestClock.adjust("7 hours");
    yield* webhook.drain();
    expect(yield* webhook.status(message.receipt)).toMatchObject({
      status: "pending",
      attempts: 5,
    });
    yield* TestClock.adjust("1 hour");
    yield* webhook.drain();
    expect(yield* webhook.status(message.receipt)).toEqual({
      status: "failed",
      attempts: 6,
      error: "Service unavailable",
    });
    const restored = makeDelivery(env.DB, "webhook", {
      send: ({ deliveryId }) => {
        deliveries.add(deliveryId);
        return Effect.void;
      },
    });
    expect(yield* restored.retry(message.receipt)).toBe(true);
    yield* restored.drain();
    expect(yield* restored.status(message.receipt)).toEqual({
      status: "sent",
      attempts: 7,
      error: null,
    });
    expect(deliveries.size).toBe(1);
  }),
);
