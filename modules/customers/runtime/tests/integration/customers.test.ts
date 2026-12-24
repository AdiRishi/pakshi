import { expect, it } from "@effect/vitest";
import { Customers } from "@pakshi/customer-service";
import { defineModule, operation } from "@pakshi/runtime";
import { openModules } from "@repo/module-fixture";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import customers from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

/** Another module that keeps its records under a customer's ID. */
const loyalty = defineModule({
  name: "loyalty",
  options: Schema.Struct({}),
  needs: [Customers],
  make: Effect.fnUntraced(function* () {
    const { resolve, lookup, userId } = yield* Customers;
    const found = Schema.NullOr(Schema.String);
    return {
      site: {
        resolve: operation(Schema.String, Schema.String, resolve),
        lookup: operation(Schema.String, found, lookup),
        userId: operation(Schema.String, found, userId),
      },
    };
  }),
});

const open = Effect.gen(function* () {
  const bindings = { db: env.DB, files: env.FILES, limiter: env.LIMITER };
  const { call } = yield* openModules(bindings, { modules: [customers, loyalty] });
  const ask =
    <Result>(operation: string) =>
    (id: string) =>
      call<Result>("loyalty", operation, "guest:desk", id);
  return {
    resolve: ask<string>("resolve"),
    lookup: ask<string | null>("lookup"),
    userId: ask<string | null>("userId"),
  };
});

it.effect("concurrent first purchases keep the same customer after a restart", () =>
  Effect.gen(function* () {
    const { resolve } = yield* open;
    const other = yield* open;
    const [first, second] = yield* Effect.all([resolve("listener"), other.resolve("listener")], {
      concurrency: 2,
    });
    expect(first).not.toBe("listener");
    expect(second).toBe(first);

    const restarted = yield* open;
    expect(yield* restarted.resolve("listener")).toBe(first);
    expect(yield* restarted.lookup("listener")).toBe(first);
    expect(yield* restarted.userId(first)).toBe("listener");
  }),
);

it.effect("lookups preserve opaque account IDs and never register a new customer", () =>
  Effect.gen(function* () {
    const { resolve, lookup, userId } = yield* open;
    const first = yield* resolve("Listener");
    expect(yield* lookup("listener")).toBeNull();
    expect(yield* lookup("listener")).toBeNull();
    expect(yield* userId("Listener")).toBeNull();

    const other = yield* resolve("listener");
    expect(other).not.toBe(first);
    expect(yield* userId(first)).toBe("Listener");
    expect(yield* userId(other)).toBe("listener");
  }),
);
