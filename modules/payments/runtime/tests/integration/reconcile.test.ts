import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { basket, orderFor, shop } from "../basket.ts";
import { ready } from "../storefront.ts";

const tables = ["payments_checkouts", "commerce_purchases", "commerce_stock_changes"];

/** Rewinds the database to the moment the buyer confirmed, before the merchant replied. */
const confirmThenRewind = Effect.gen(function* () {
  const site = yield* shop();
  const { checkout, merchant, commerce, orders } = site;
  const claim = yield* basket(site);
  const { checkoutId } = yield* ready(checkout.confirm(claim));
  yield* Effect.promise(() => env.DB.exec("UPDATE payments_checkouts SET session_id = NULL"));
  return { checkout, merchant, commerce, orders, claim, checkoutId };
});

it.effect("an operator finds a payment the restored database never saw, by checkout ID", () =>
  Effect.gen(function* () {
    const { checkout, merchant, commerce, orders, checkoutId } = yield* confirmThenRewind;
    merchant.pay(checkoutId);
    const paid = { checkoutId, status: "paid", fulfilment: "pending", refunded: 0 };
    expect(yield* checkout.reconcile({ checkoutId })).toEqual(paid);
    expect(yield* checkout.reconcile({ checkoutId })).toEqual(paid);
    yield* checkout.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "placed", amount: 2220 });
    expect((yield* commerce.staff.overview()).stock).toMatchObject([{ onHand: 3, held: 0 }]);
  }),
);

it.effect("a closed session frees the basket and an open one keeps its original link", () =>
  Effect.gen(function* () {
    const { checkout, merchant, commerce, claim, checkoutId } = yield* confirmThenRewind;
    expect(yield* checkout.reconcile({ checkoutId })).toEqual({ checkoutId, status: "pending" });
    const { current } = merchant.session(checkoutId);
    if (current.status !== "open") throw new Error(current.status);
    expect(yield* checkout.recover(claim)).toMatchObject({ action: current.action });
    merchant.close(checkoutId);
    expect(yield* checkout.reconcile({ checkoutId })).toEqual({ checkoutId, status: "expired" });
    expect((yield* commerce.staff.overview()).stock).toMatchObject([{ held: 0 }]);
    expect(merchant.sessions.size).toBe(1);
  }),
);

it.effect("reconciling says when a checkout is missing or its merchant cannot answer", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* confirmThenRewind;
    merchant.unavailable = true;
    expect(yield* checkout.reconcile({ checkoutId })).toEqual({ status: "unreachable" });
    yield* Effect.promise(() =>
      env.DB.batch(tables.map((name) => env.DB.prepare(`DELETE FROM ${name}`))),
    );
    expect(yield* checkout.reconcile({ checkoutId })).toEqual({ status: "missing" });
  }),
);
