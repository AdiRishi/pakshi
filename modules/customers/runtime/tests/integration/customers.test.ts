import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";

import { makeCustomers } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

it.effect("concurrent first purchases keep the same customer after a restart", () =>
  Effect.gen(function* () {
    const customers = makeCustomers(env.DB);
    yield* customers.initialize();
    const [first, second] = yield* Effect.all(
      [customers.resolve("listener"), makeCustomers(env.DB).resolve("listener")],
      { concurrency: 2 },
    );
    expect(first).not.toBe("listener");
    expect(second).toBe(first);

    const restarted = makeCustomers(env.DB);
    yield* restarted.initialize();
    expect(yield* restarted.lookup("listener")).toBe(first);
    expect(yield* restarted.userId(first)).toBe("listener");
  }),
);

it.effect("lookups preserve opaque account IDs and never register a new customer", () =>
  Effect.gen(function* () {
    const customers = makeCustomers(env.DB);
    yield* customers.initialize();
    const first = yield* customers.resolve("Listener");
    expect(yield* customers.lookup("listener")).toBeNull();
    expect(yield* customers.lookup("listener")).toBeNull();
    expect(yield* customers.userId("Listener")).toBeNull();

    const other = yield* customers.resolve("listener");
    expect(other).not.toBe(first);
    expect(yield* customers.userId(first)).toBe("Listener");
    expect(yield* customers.userId(other)).toBe("listener");
  }),
);
