import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeCheckout, type CheckoutOptions } from "../../src/checkout.ts";
import { basket, orderFor } from "../basket.ts";
import { buyer, storefront } from "../storefront.ts";

const backup = Effect.fnUntraced(function* (options: CheckoutOptions) {
  const [dump] = yield* Effect.promise(() =>
    env.DB.prepare("PRAGMA miniflare_d1_export(?,?,?);").bind(0, 0).raw<string[]>(),
  );
  if (!dump) throw new Error("Missing D1 export");
  yield* Effect.promise(() => env.RESTORED.batch(dump.map((sql) => env.RESTORED.prepare(sql))));
  const restored = makeCheckout({ ...options, db: env.RESTORED });
  yield* restored.initialize();
  return restored;
});

it.effect("gift credit cannot settle until the accepted cart survives outside D1", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout, 3000);
    const interrupted = makeCheckout({
      ...options,
      attempts: {
        get: env.ATTEMPTS.get.bind(env.ATTEMPTS),
        put: async () => {
          throw new Error("Writes paused");
        },
      },
    });
    const pending = yield* interrupted.confirm(claim);
    if (pending.status !== "pending") throw new Error(pending.status);
    const { checkoutId } = pending;
    yield* interrupted.drain();
    expect(yield* interrupted.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    expect(yield* interrupted.access.read.resources("kim")).toEqual(new Set());
    expect(yield* interrupted.commerce.staff.overview()).toMatchObject({
      stock: [{ held: 2, onHand: 5 }],
      giftCards: [{ held: 2520, balance: 3000 }],
    });
    yield* TestClock.adjust("1 minute");
    yield* checkout.drain();
    expect(yield* checkout.recover(claim)).toMatchObject({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
    });
    expect(yield* orderFor(checkout, checkoutId)).toMatchObject({ amount: 0, status: "placed" });
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("a second tab cannot claim the same cart through another quote after a rewind", () =>
  Effect.gen(function* () {
    const { checkout, merchant, options } = yield* storefront();
    const claim = yield* basket(checkout);
    const { customerId, recipientId } = claim;
    const other = yield* checkout.commerce.site.prepare({
      buyer,
      cartId: "walks",
      customerId,
      recipientId,
    });
    if (other.status !== "ready") throw new Error(other.status);
    const restored = yield* backup(options);
    const original = yield* checkout.confirm(claim);
    expect(original.status).toBe("ready");
    expect(yield* restored.confirm({ ...claim, quoteId: other.quote.id })).toEqual({
      status: "blocked",
      reason: "conflict",
    });
    expect(yield* restored.commerce.accepted({ buyer, quoteId: other.quote.id })).toBeNull();
    expect(yield* restored.recover(claim)).toEqual(original);
    expect(merchant.sessions.size).toBe(1);
  }),
);
