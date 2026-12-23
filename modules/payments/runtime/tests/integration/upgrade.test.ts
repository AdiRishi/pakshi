import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { makeCheckout } from "../../src/checkout.ts";
import { basket, orderFor } from "../basket.ts";
import { RefundingMerchant } from "../merchant.ts";
import { positiveCharges } from "../positive-charges.ts";
import { buyer, offers, ready } from "../storefront.ts";

const oldShop = Effect.fnUntraced(function* (definitions: readonly string[]) {
  yield* Effect.promise(() => env.DB.batch(definitions.map((sql) => env.DB.prepare(sql))));
  const provider = new RefundingMerchant();
  const options = {
    db: env.DB,
    attempts: env.ATTEMPTS,
    offers,
    provider,
    returnOrigin: "https://walks.example",
  };
  const existing = makeCheckout(options);
  yield* existing.commerce.initialize();
  const { checkoutId } = yield* ready(
    existing.start({ buyer, offer: "map", idempotencyKey: "printed" }),
  );
  provider.pay(checkoutId);
  yield* existing.drain();
  const prior = yield* orderFor(existing, checkoutId);
  const link = yield* existing.orders.staff.issueLink(prior);
  if (!link) throw new Error("Missing order link");
  return { existing, options, link, checkoutId, prior, provider };
});

it.effect(
  "a shop can accept gift-only sales without invalidating earlier receipts, links or refunds",
  () =>
    Effect.gen(function* () {
      const { existing, options, link, checkoutId, prior, provider } =
        yield* oldShop(positiveCharges);
      const partial = { checkoutId, amount: 100, idempotencyKey: "credit" };
      yield* existing.refund(partial);
      yield* existing.drain();

      const checkout = makeCheckout(options);
      yield* checkout.initialize();
      yield* checkout.initialize();
      expect(yield* checkout.orders.site.get(link, null)).toMatchObject({
        orderId: prior.orderId,
        status: "placed",
        refunded: 100,
      });
      expect(yield* checkout.refund(partial)).toEqual({ status: "succeeded", refunded: 100 });
      const paid = yield* checkout.confirm(yield* basket(checkout, 3000));
      if (paid.status !== "paid") throw new Error(paid.status);
      yield* checkout.drain();
      expect(yield* orderFor(checkout, paid.checkoutId)).toMatchObject({
        status: "placed",
        amount: 0,
      });
      expect(
        yield* checkout.refund({ checkoutId: paid.checkoutId, amount: 0, idempotencyKey: "undo" }),
      ).toEqual({
        status: "succeeded",
        refunded: 0,
      });
      yield* checkout.drain();
      expect(yield* orderFor(checkout, paid.checkoutId)).toMatchObject({ status: "cancelled" });
      expect(provider.issued.size).toBe(1);
    }),
);

it.effect(
  "an unsupported cascading relationship blocks the upgrade without deleting the order link",
  () =>
    Effect.gen(function* () {
      const cascade = positiveCharges.map((sql) =>
        sql.replace(
          "PRIMARY KEY REFERENCES orders(order_id),",
          "PRIMARY KEY REFERENCES orders(order_id) ON DELETE CASCADE,",
        ),
      );
      const { existing, link, prior } = yield* oldShop(cascade);
      expect(yield* Effect.exit(existing.initialize())).toMatchObject({ _tag: "Failure" });
      expect(yield* existing.orders.site.get(link, null)).toMatchObject({ orderId: prior.orderId });
    }),
);
