import { expect, it } from "@effect/vitest";
import { makeTestInbox } from "@repo/test-inbox";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makeEmail } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const message = { receipt: "W-104", form: "group-enquiry", destination: "duty" };

const setup = Effect.gen(function* () {
  const inbox = makeTestInbox(env.DB);
  const email = makeEmail(env.DB, inbox);
  yield* inbox.initialize();
  yield* email.initialize();
  yield* Effect.promise(() =>
    env.DB.batch([
      env.DB.prepare(
        "CREATE TABLE submissions (receipt TEXT PRIMARY KEY, request_key TEXT UNIQUE)",
      ),
      env.DB.prepare("INSERT INTO submissions SELECT 'W-104', 'guest-1' WHERE 1"),
      email.enqueue(message),
    ]),
  );
  return { inbox, email };
});

it.effect("skips notifications when a duplicate key or an unmet condition prevents an insert", () =>
  Effect.gen(function* () {
    const { email, inbox } = yield* setup;
    yield* Effect.promise(() =>
      env.DB.batch([
        env.DB.prepare(`INSERT INTO submissions SELECT 'W-105', 'guest-1' WHERE 1
          ON CONFLICT(request_key) DO NOTHING`),
        email.enqueue({ ...message, receipt: "W-105" }),
        env.DB.prepare("INSERT INTO submissions SELECT 'W-106', 'guest-2' WHERE 0"),
        email.enqueue({ ...message, receipt: "W-106" }),
      ]),
    );
    yield* email.drain();
    expect(yield* inbox.list()).toMatchObject([message]);
    expect(yield* email.status("W-105")).toBeNull();
    expect(yield* email.status("W-106")).toBeNull();
  }),
);

it.effect("stops retrying a failed notification until staff request another attempt", () =>
  Effect.gen(function* () {
    const { inbox, email } = yield* setup;
    yield* inbox.setAvailable(false);
    yield* email.drain();
    yield* TestClock.adjust("1 second");
    yield* email.drain();
    yield* TestClock.adjust("1 second");
    yield* email.drain();
    expect(yield* email.status(message.receipt)).toMatchObject({ status: "pending", attempts: 2 });
    yield* TestClock.adjust("1 second");
    yield* email.drain();
    expect(yield* email.status(message.receipt)).toEqual({
      status: "failed",
      attempts: 3,
      error: "Test inbox unavailable",
    });

    yield* inbox.setAvailable(true);
    yield* TestClock.adjust("1 day");
    yield* email.drain();
    expect(yield* inbox.list()).toEqual([]);
    expect(yield* email.retry(message.receipt)).toBe(true);
    yield* email.drain();
    expect(yield* email.status(message.receipt)).toEqual({
      status: "sent",
      attempts: 4,
      error: null,
    });
    expect(yield* email.retry(message.receipt)).toBe(false);
    expect(yield* inbox.list()).toMatchObject([message]);
  }),
);

it.effect("stops automatic delivery when even the final attempt loses its reply", () =>
  Effect.gen(function* () {
    const { email, inbox } = yield* setup;
    const interrupted = makeEmail(env.DB, { send: () => Effect.interrupt });
    for (let attempt = 0; attempt < 3; attempt++) {
      yield* Effect.exit(interrupted.drain());
      yield* TestClock.adjust("1 minute");
    }
    yield* email.drain();
    expect(yield* inbox.list()).toEqual([]);
    expect(yield* email.status(message.receipt)).toMatchObject({
      status: "failed",
      attempts: 3,
      error: "Provider did not reply",
    });
  }),
);

it.effect("recovers after losing the provider reply without sending a duplicate", () =>
  Effect.gen(function* () {
    const { inbox } = yield* setup;
    const interrupted = makeEmail(env.DB, {
      send: (delivery) => Effect.andThen(inbox.send(delivery), Effect.interrupt),
    });
    yield* Effect.exit(interrupted.drain());
    expect(yield* inbox.list()).toMatchObject([message]);

    const restarted = makeEmail(env.DB, makeTestInbox(env.DB));
    yield* restarted.initialize();
    yield* restarted.drain();
    expect(yield* restarted.status(message.receipt)).toMatchObject({
      status: "pending",
      attempts: 1,
    });
    yield* TestClock.adjust("1 minute");
    yield* restarted.drain();
    expect(yield* restarted.status(message.receipt)).toMatchObject({ status: "sent", attempts: 2 });
    expect(yield* inbox.list()).toMatchObject([message]);
  }),
);
