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
    const { resolve, lookup, find } = yield* Customers;
    const found = Schema.NullOr(Schema.String);
    return {
      site: {
        resolve: operation(Schema.String, Schema.String, resolve),
        lookup: operation(Schema.String, found, lookup),
        userId: operation(Schema.String, found, (id) =>
          Effect.map(find({ ids: [id] }), ([customer]) => customer?.userId ?? null),
        ),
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

it.effect("each account keeps one customer of its own, and looking one up creates none", () =>
  Effect.gen(function* () {
    const { resolve, lookup, userId } = yield* open;
    const [first, second] = yield* Effect.all([resolve("listener"), resolve("listener")], {
      concurrency: 2,
    });
    expect(second).toBe(first);
    expect(yield* lookup("listener")).toBe(first);
    expect(yield* userId(first)).toBe("listener");

    expect(yield* lookup("Listener")).toBeNull();
    expect(yield* lookup("Listener")).toBeNull();
    const other = yield* resolve("Listener");
    expect(other).not.toBe(first);
    expect(yield* userId(other)).toBe("Listener");
  }),
);
