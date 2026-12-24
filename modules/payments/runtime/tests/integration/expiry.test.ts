import { expect, it } from "@effect/vitest";
import type { PaymentRequest } from "@pakshi/payment-service";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeCheckout, type Checkout } from "../../src/checkout.ts";
import { basket, orderFor } from "../basket.ts";
import { audio, Merchant, open, setup } from "../merchant.ts";
import { buyer, ready, storefront } from "../storefront.ts";

const cart = { buyer, cartId: "walks" };

const balances = Effect.fnUntraced(function* (checkout: Checkout) {
  const { stock, giftCards } = yield* checkout.commerce.staff.overview();
  return { map: stock[0], card: giftCards[0] };
});

it.effect("an abandoned checkout gives its stock, credit and basket back after 35 minutes", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* TestClock.adjust("34 minutes");
    yield* checkout.drain();
    expect(yield* balances(checkout)).toMatchObject({ map: { held: 2 }, card: { held: 300 } });

    yield* TestClock.adjust("2 minutes");
    yield* checkout.drain();
    expect(merchant.session(checkoutId).current.status).toBe("expired");
    expect(yield* balances(checkout)).toMatchObject({
      map: { onHand: 5, held: 0 },
      card: { balance: 300, held: 0 },
    });
    expect((yield* checkout.commerce.site.cart(cart))?.acceptedQuoteId).toBeNull();
    expect(yield* checkout.confirm(claim)).toEqual({ checkoutId, status: "expired" });
  }),
);

it.effect("the merchant learns when each session must stop taking payment", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_770_000_000_000);
    const { payments, merchant } = yield* setup();
    const { checkoutId } = yield* open(payments);
    expect(merchant.session(checkoutId).request).toMatchObject({
      createdAt: 1_770_000_000_000,
      expiresAt: 1_770_002_100_000,
    });
  }),
);

it.effect("a buyer who cancels can edit the basket and buy it again", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    const first = yield* ready(checkout.confirm(claim));
    expect(yield* checkout.cancel({ ...claim, buyer: "guest:other" })).toBeNull();
    expect(yield* checkout.cancel(claim)).toEqual({
      checkoutId: first.checkoutId,
      status: "expired",
    });
    expect(yield* balances(checkout)).toMatchObject({ map: { held: 0 }, card: { held: 0 } });

    const { site } = checkout.commerce;
    const current = yield* site.cart(cart);
    if (!current) throw new Error("Missing cart");
    const { market, currency, delivery, revision } = current;
    expect(
      yield* site.saveCart({
        ...cart,
        market,
        currency,
        delivery,
        revision,
        idempotencyKey: "fewer",
        lines: [{ variantId: "map", quantity: 1 }],
        giftCardCode: null,
      }),
    ).toMatchObject({ status: "saved" });
    const plan = yield* site.prepare(cart);
    if (plan.status !== "ready") throw new Error(plan.status);
    const second = yield* ready(checkout.confirm({ buyer, quoteId: plan.quote.id }));
    merchant.pay(second.checkoutId);
    yield* checkout.drain();
    expect((yield* orderFor(checkout, second.checkoutId)).terms.lines).toMatchObject([
      { variantId: "map", quantity: 1 },
    ]);
    expect(yield* balances(checkout)).toMatchObject({ map: { onHand: 4, held: 0 } });
  }),
);

it.effect("cancelling after the buyer has paid completes the purchase", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    merchant.pay(checkoutId);
    expect(yield* checkout.cancel(claim)).toMatchObject({ checkoutId, status: "paid" });
    yield* checkout.drain();
    expect(yield* orderFor(checkout, checkoutId)).toMatchObject({ status: "placed" });
    expect(yield* balances(checkout)).toMatchObject({ map: { onHand: 3, held: 0 } });
  }),
);

it.effect(
  "a charge in flight keeps its holds past the deadline until the merchant settles it",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      const session = merchant.session(checkoutId);
      session.current = { ...session.current, status: "pending" };
      expect(yield* checkout.cancel(claim)).toEqual({ checkoutId, status: "pending" });
      yield* TestClock.adjust("36 minutes");
      yield* checkout.drain();
      expect(yield* balances(checkout)).toMatchObject({ map: { held: 2 }, card: { held: 300 } });
      merchant.pay(checkoutId);
      yield* TestClock.adjust("2 hours");
      yield* checkout.drain();
      expect(yield* orderFor(checkout, checkoutId)).toMatchObject({ status: "placed" });
    }),
);

it.effect(
  "a payment that lands after expiry takes the goods once, even if the basket moved on",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant } = yield* storefront();
      const claim = yield* basket(checkout);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      yield* checkout.cancel(claim);
      const { site } = checkout.commerce;
      const { recipientId } = claim;
      const plan = yield* site.prepare({ ...cart, recipientId });
      if (plan.status !== "ready") throw new Error(plan.status);
      const second = { buyer, quoteId: plan.quote.id, recipientId };
      yield* ready(checkout.confirm(second));
      yield* checkout.cancel(second);

      merchant.pay(checkoutId);
      const notice = merchant.notice(checkoutId);
      expect(yield* checkout.webhook(notice)).toBe(true);
      expect(yield* checkout.webhook(notice)).toBe(true);
      yield* checkout.drain();
      yield* checkout.drain();
      expect(yield* orderFor(checkout, checkoutId)).toMatchObject({
        status: "placed",
        amount: 2220,
      });
      expect(yield* balances(checkout)).toMatchObject({
        map: { onHand: 3, held: 0 },
        card: { balance: 0, held: 0 },
      });
      expect(yield* checkout.commerce.site.cart(cart)).toMatchObject({ acceptedQuoteId: null });
    }),
);

it.effect("a late payment for goods that have since sold can be refunded and never ships", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* checkout.cancel(claim);
    const { staff } = checkout.commerce;
    const map = (yield* staff.overview()).stock[0];
    if (!map) throw new Error("Missing stock");
    const sold = { variantId: "map", reason: "Sold at the market" };
    yield* staff.adjustStock({
      ...sold,
      revision: map.revision,
      idempotencyKey: "gone",
      delta: -5,
    });
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: "paid",
      fulfilment: "pending",
    });
    expect(yield* checkout.access.read.resources("kim")).toEqual(new Set());

    // The hold ended before the money came, so the card still has its credit.
    const { giftCard, balance } = (yield* checkout.staff.get({ checkoutId })) ?? {};
    expect(giftCard).toBe(0);
    if (!balance?.nextKey) throw new Error("Staff cannot refund");
    yield* checkout.refund({ checkoutId, idempotencyKey: balance.nextKey, amount: 2220 });
    yield* checkout.drain();
    const restocked = (yield* staff.overview()).stock[0];
    if (!restocked) throw new Error("Missing stock");
    yield* staff.adjustStock({
      ...sold,
      revision: restocked.revision,
      idempotencyKey: "new-print",
      delta: 5,
    });
    yield* TestClock.adjust("1 day");
    yield* checkout.drain();
    expect(yield* checkout.orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    expect(yield* balances(checkout)).toMatchObject({ map: { onHand: 5, held: 0 } });
    expect((yield* checkout.staff.get({ checkoutId }))?.balance).toMatchObject({
      full: true,
      applying: false,
    });
  }),
);

it.effect("a checkout the merchant refuses closes at once and frees the basket", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    merchant.refuse = true;
    const refused = yield* checkout.confirm(claim);
    expect(refused).toMatchObject({ status: "rejected" });
    expect(yield* checkout.confirm(claim)).toEqual(refused);
    expect(yield* balances(checkout)).toMatchObject({ map: { held: 0 }, card: { held: 0 } });
    expect((yield* checkout.commerce.site.cart(cart))?.acceptedQuoteId).toBeNull();
    expect((yield* checkout.staff.list({ status: "rejected" })).items).toHaveLength(1);
  }),
);

it.effect("a session nobody received cannot hold stock past the deadline", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const claim = yield* basket(checkout);
    merchant.loseReply = true;
    expect(yield* checkout.confirm(claim)).toMatchObject({ status: "pending" });
    merchant.unavailable = true;
    yield* TestClock.adjust("36 minutes");
    yield* checkout.drain();
    expect(yield* balances(checkout)).toMatchObject({ map: { held: 0 }, card: { held: 0 } });
  }),
);

it.effect("a crowd of abandoned checkouts cannot delay a payment whose notice was lost", () =>
  Effect.gen(function* () {
    class Counting extends Merchant {
      reads = 0;
      override read(request: PaymentRequest, sessionId: string) {
        this.reads++;
        return super.read(request, sessionId);
      }
    }
    const provider = new Counting();
    const { payments, grants } = yield* setup({ provider });
    const start = (key: string) => open(payments, { ...audio, idempotencyKey: key });
    for (let index = 0; index < 12; index++) yield* start("abandoned-" + index);
    yield* TestClock.adjust("10 minutes");
    yield* payments.drain();
    const { checkoutId } = yield* start("live");
    provider.pay(checkoutId);
    yield* TestClock.adjust("1 minute");
    provider.reads = 0;
    yield* payments.drain();
    expect(grants.has(checkoutId)).toBe(true);
    expect(provider.reads).toBe(1);
  }),
);

it.effect("two workers closing the same checkout release its holds once", () =>
  Effect.gen(function* () {
    const { checkout, options } = yield* storefront();
    const claim = yield* basket(checkout);
    yield* ready(checkout.confirm(claim));
    yield* TestClock.adjust("36 minutes");
    yield* Effect.all([checkout.drain(), makeCheckout(options).drain()], { concurrency: 2 });
    const changes = yield* checkout.commerce.staff.stockChanges({ variantId: "map" });
    expect(changes.map(({ kind }) => kind)).toEqual(["release", "hold", "adjustment"]);
  }),
);
