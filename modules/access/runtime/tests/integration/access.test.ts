import { expect, it } from "@effect/vitest";
import type { Purchase } from "@pakshi/access-service";
import { makeCustomers } from "@pakshi/customers-runtime";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { makeAccess } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const setup = Effect.gen(function* () {
  const customers = makeCustomers(env.DB);
  const access = makeAccess({ db: env.DB, customers });
  yield* customers.initialize();
  yield* access.initialize();
  const customerId = yield* customers.resolve("listener");
  const purchase: Purchase = {
    checkoutId: "audio-1",
    customerId,
    resources: ["harbour-loop"],
  };
  return { customers, purchase, ...access };
});

it.effect("returns only resources owned by this account, including on a large library page", () =>
  Effect.gen(function* () {
    const { read, purchases, customers, purchase } = yield* setup;
    yield* purchases.fulfil(purchase);
    yield* purchases.fulfil({ ...purchase, checkoutId: "audio-2", resources: ["hills"] });
    yield* purchases.fulfil({
      checkoutId: "audio-3",
      customerId: yield* customers.resolve("other"),
      resources: ["headland"],
    });

    const page = Array.from({ length: 120 }, (_, index) => `walk-${index}`);
    page.push("harbour-loop", "headland", "harbour-loop");
    expect(yield* read.hasMany("listener", page)).toEqual(new Set(["harbour-loop"]));
    expect(yield* read.hasMany("listener", [])).toEqual(new Set());
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "hills"]));
    expect(yield* read.has("other", "harbour-loop")).toBe(false);
    expect(yield* read.resources("visitor")).toEqual(new Set());
    expect(yield* customers.lookup("visitor")).toBeNull();
  }),
);

it.effect("refunding one checkout preserves a second purchase of the same recording", () =>
  Effect.gen(function* () {
    const { read, purchases, purchase } = yield* setup;
    const second = { ...purchase, checkoutId: "audio-2" };
    yield* purchases.fulfil(purchase);
    yield* purchases.fulfil(second);
    yield* purchases.refund(purchase);
    yield* purchases.refund(purchase);
    expect(yield* read.has("listener", "harbour-loop")).toBe(true);

    yield* purchases.refund(second);
    expect(yield* read.has("listener", "harbour-loop")).toBe(false);
  }),
);

it.effect("an early refund survives restart and repeated payment confirmations", () =>
  Effect.gen(function* () {
    const { customers, purchases, purchase } = yield* setup;
    yield* purchases.refund(purchase);
    const restarted = makeAccess({ db: env.DB, customers });
    yield* restarted.initialize();
    yield* restarted.purchases.fulfil(purchase);
    yield* restarted.purchases.fulfil(purchase);
    expect(yield* restarted.read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a refund wins even when a paid replay runs concurrently", () =>
  Effect.gen(function* () {
    const { read, purchases, purchase } = yield* setup;
    yield* purchases.fulfil(purchase);
    yield* Effect.all([purchases.refund(purchase), purchases.fulfil(purchase)], { concurrency: 2 });
    expect(yield* read.has("listener", "harbour-loop")).toBe(false);
  }),
);

it.effect("a reused checkout cannot transfer a purchase or refund a different resource", () =>
  Effect.gen(function* () {
    const { read, purchases, customers, purchase } = yield* setup;
    const other = yield* customers.resolve("other");
    yield* purchases.fulfil(purchase);
    const transfer = yield* Effect.result(purchases.fulfil({ ...purchase, customerId: other }));
    const refund = yield* Effect.result(purchases.refund({ ...purchase, resources: ["hills"] }));
    expect(Result.isFailure(transfer)).toBe(true);
    expect(Result.isFailure(refund)).toBe(true);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop"]));
    expect(yield* read.resources("other")).toEqual(new Set());
  }),
);

it.effect("a checkout grants and refunds its complete resource set regardless of line order", () =>
  Effect.gen(function* () {
    const { read, purchases, purchase } = yield* setup;
    const { checkoutId, customerId } = purchase;
    const bundle = {
      checkoutId,
      customerId,
      resources: ["harbour-loop", "beach", "beach"],
    } as const;
    yield* purchases.fulfil(bundle);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "beach"]));
    const reordered = { checkoutId, customerId, resources: ["beach", "harbour-loop"] } as const;
    yield* purchases.refund(reordered);
    yield* purchases.fulfil(bundle);
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a conflicting replay cannot add, remove or transfer a single item of a bundle", () =>
  Effect.gen(function* () {
    const { read, purchases, customers, purchase } = yield* setup;
    const { checkoutId, customerId } = purchase;
    const bundle = { checkoutId, customerId, resources: ["harbour-loop", "beach"] } as const;
    yield* purchases.fulfil(bundle);
    const other = yield* customers.resolve("another");
    expect(yield* Effect.isFailure(purchases.refund(purchase))).toBe(true);
    expect(yield* Effect.isFailure(purchases.fulfil({ ...bundle, customerId: other }))).toBe(true);
    expect(
      yield* Effect.isFailure(purchases.fulfil({ ...bundle, resources: ["beach", "hills"] })),
    ).toBe(true);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "beach"]));
    expect(yield* read.resources("another")).toEqual(new Set());
  }),
);
