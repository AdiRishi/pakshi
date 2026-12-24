import { expect, it } from "@effect/vitest";
import type { PaymentRequest, PaymentSession } from "@pakshi/payment-service";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { basket, orderFor, quoteFor, shop } from "../basket.ts";
import { access, buyer, ready, recording, storefront, type Checkout } from "../storefront.ts";

const cart = { buyer, cartId: "walks" };

const balances = Effect.fnUntraced(function* ({ staff }: Checkout["commerce"]) {
  const { stock, giftCards } = yield* staff.overview();
  return { map: stock[0], card: giftCards[0] };
});

const count = Effect.fnUntraced(function* (
  { staff }: Checkout["commerce"],
  idempotencyKey: string,
  delta: number,
) {
  const map = (yield* staff.overview()).stock[0];
  if (!map) throw new Error("Missing stock");
  const { revision } = map;
  yield* staff.adjustStock({ variantId: "map", reason: "Count", revision, idempotencyKey, delta });
});

it.effect("an abandoned checkout gives its stock, credit and basket back after 35 minutes", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce } = site;
    const claim = yield* basket(site);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* TestClock.adjust("34 minutes");
    yield* checkout.drain();
    expect(yield* balances(commerce)).toMatchObject({ map: { held: 2 }, card: { held: 300 } });

    yield* TestClock.adjust("2 minutes");
    yield* checkout.drain();
    expect(merchant.session(checkoutId).current.status).toBe("expired");
    expect(yield* balances(commerce)).toMatchObject({
      map: { onHand: 5, held: 0 },
      card: { balance: 300, held: 0 },
    });
    expect((yield* commerce.site.cart(cart))?.acceptedQuoteId).toBeNull();
    expect(yield* checkout.confirm(claim)).toEqual({ checkoutId, status: "expired" });
  }),
);

it.effect("30 days after a payment ran out, nothing is left of what the buyer entered", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const paid = yield* ready(checkout.start({ ...recording, idempotencyKey: "paid" }));
    merchant.pay(paid.checkoutId);
    yield* checkout.webhook(merchant.notice(paid.checkoutId));
    const { checkoutId } = yield* ready(checkout.start(recording));
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    yield* TestClock.adjust("29 days");
    yield* checkout.cleanUp();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({ status: "expired" });
    yield* TestClock.adjust("2 days");
    yield* checkout.cleanUp();
    expect(yield* checkout.status({ buyer, checkoutId })).toBeNull();
    expect(yield* checkout.status({ buyer, ...paid })).toMatchObject({ status: "paid" });
  }),
);

it.effect("an unpaid basket is gone after 30 days, but one that was paid late keeps waiting", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const claim = yield* basket(site);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* checkout.cancel(claim);
    const again = yield* quoteFor(commerce);
    yield* ready(checkout.confirm(again));
    yield* checkout.cancel(again);
    yield* count(commerce, "sold-out", -5);
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.work();

    yield* TestClock.adjust("31 days");
    yield* checkout.cleanUp();
    yield* checkout.cleanUp();
    expect(yield* checkout.confirm(again)).toEqual({ status: "blocked", reason: "missing" });
    yield* count(commerce, "new-print", 5);
    yield* checkout.work();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "placed" });
  }),
);

it.effect("a buyer who cancels can edit the basket and buy it again", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const claim = yield* basket(site);
    const first = yield* ready(checkout.confirm(claim));
    expect(yield* checkout.cancel({ ...claim, buyer: "guest:other" })).toBeNull();
    expect(yield* checkout.cancel(claim)).toEqual({
      checkoutId: first.checkoutId,
      status: "expired",
    });
    expect(yield* balances(commerce)).toMatchObject({ map: { held: 0 }, card: { held: 0 } });

    const { cart: readCart, saveCart } = commerce.site;
    const current = yield* readCart(cart);
    if (!current) throw new Error("Missing cart");
    const { market, currency, delivery, revision } = current;
    expect(
      yield* saveCart({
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
    const second = yield* ready(checkout.confirm(yield* quoteFor(commerce)));
    merchant.pay(second.checkoutId);
    yield* checkout.drain();
    expect((yield* orderFor(orders, second.checkoutId)).terms.lines).toMatchObject([
      { variantId: "map", quantity: 1 },
    ]);
    expect(yield* balances(commerce)).toMatchObject({ map: { onHand: 4, held: 0 } });
  }),
);

it.effect("cancelling after the buyer has paid completes the purchase", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const claim = yield* basket(site);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    merchant.pay(checkoutId);
    expect(yield* checkout.cancel(claim)).toMatchObject({ checkoutId, status: "paid" });
    yield* checkout.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "placed" });
    expect(yield* balances(commerce)).toMatchObject({ map: { onHand: 3, held: 0 } });
  }),
);

it.effect(
  "a charge in flight keeps its holds past the deadline until the merchant settles it",
  () =>
    Effect.gen(function* () {
      const site = yield* shop();
      const { checkout, merchant, commerce, orders } = site;
      const claim = yield* basket(site);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      const session = merchant.session(checkoutId);
      session.current = { ...session.current, status: "pending" };
      expect(yield* checkout.cancel(claim)).toEqual({ checkoutId, status: "pending" });
      yield* TestClock.adjust("36 minutes");
      yield* checkout.drain();
      expect(yield* balances(commerce)).toMatchObject({ map: { held: 2 }, card: { held: 300 } });
      merchant.pay(checkoutId);
      yield* TestClock.adjust("2 hours");
      yield* checkout.drain();
      expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "placed" });
    }),
);

it.effect("a late payment for goods that have since sold can be refunded and never ships", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const claim = yield* basket(site);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* checkout.cancel(claim);
    const { staff } = commerce;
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
    expect(yield* access.resources("kim")).toEqual(new Set());

    // The hold ended before the money came, so the card still has its credit.
    const { giftCard, balance } = yield* checkout.get(checkoutId);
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
    expect(yield* orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    expect(yield* balances(commerce)).toMatchObject({ map: { onHand: 5, held: 0 } });
    expect((yield* checkout.get(checkoutId)).balance).toMatchObject({
      full: true,
      applying: false,
    });
  }),
);

/** Cannot close a session, so a buyer can pay for four days after Pakshi stops offering it. */
class OpenEnded extends RefundingMerchant {
  reads = 0;
  override async read(request: PaymentRequest, sessionId: string) {
    this.reads++;
    return super.read(request, sessionId);
  }
  override async expire(request: PaymentRequest, sessionId: string): Promise<PaymentSession> {
    const session = await super.read(request, sessionId);
    if (session.status !== "open") return session;
    const { id, checkoutId, amount, currency } = session;
    const lateUntil = request.expiresAt + 4 * 24 * 60 * 60 * 1000;
    return { id, checkoutId, amount, currency, status: "expired", lateUntil };
  }
}

const abandoned = Effect.gen(function* () {
  const merchant = new OpenEnded();
  const site = yield* storefront({ merchant });
  const { checkoutId } = yield* ready(site.checkout.start(recording));
  yield* TestClock.adjust("36 minutes");
  yield* site.checkout.drain();
  const { status } = yield* site.checkout.get(checkoutId);
  if (status !== "expired") throw new Error(status);
  return { ...site, merchant, checkoutId };
});

it.effect("a late payment is found without a notice while the merchant can still take one", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* abandoned;
    yield* TestClock.adjust("3 days");
    yield* checkout.drain();
    merchant.pay(checkoutId);
    yield* TestClock.adjust("6 hours");
    yield* checkout.drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
  }),
);

it.effect("a checkout that was paid late while the merchant was silent is never deleted", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* abandoned;
    merchant.pay(checkoutId);
    merchant.unavailable = true;
    for (let day = 0; day < 33; day++) {
      yield* TestClock.adjust("1 day");
      yield* checkout.drain();
    }
    yield* checkout.cleanUp();
    merchant.unavailable = false;
    expect(yield* checkout.reconcile(checkoutId)).toMatchObject({ status: "paid" });
    yield* checkout.drain();
    expect(yield* access.has("kim", "harbour-loop")).toBe(true);
  }),
);
