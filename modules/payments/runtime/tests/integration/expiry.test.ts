import { expect, it } from "@effect/vitest";
import type { PaymentRequest } from "@pakshi/payment-service";
import { RefundingMerchant } from "@repo/store-fixture";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { address, basket, orderFor, quoteFor, shop } from "../basket.ts";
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

it.effect("the merchant learns when each session must stop taking payment", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_770_000_000_000);
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    expect(merchant.session(checkoutId).request).toMatchObject({
      createdAt: 1_770_000_000_000,
      expiresAt: 1_770_002_100_000,
    });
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

it.effect(
  "a payment that lands after expiry takes the goods once, even if the basket moved on",
  () =>
    Effect.gen(function* () {
      const site = yield* shop();
      const { checkout, merchant, commerce, orders } = site;
      const claim = yield* basket(site);
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      yield* checkout.cancel(claim);
      const second = yield* quoteFor(commerce);
      yield* ready(checkout.confirm(second));
      yield* checkout.cancel(second);

      merchant.pay(checkoutId);
      const notice = merchant.notice(checkoutId);
      expect(yield* checkout.webhook(notice)).toBe(true);
      expect(yield* checkout.webhook(notice)).toBe(true);
      yield* checkout.drain();
      yield* checkout.drain();
      expect(yield* orderFor(orders, checkoutId)).toMatchObject({
        status: "placed",
        amount: 2220,
      });
      expect(yield* balances(commerce)).toMatchObject({
        map: { onHand: 3, held: 0 },
        card: { balance: 0, held: 0 },
      });
      expect(yield* commerce.site.cart(cart)).toMatchObject({ acceptedQuoteId: null });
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

it.effect("a checkout the merchant refuses closes at once and frees the basket", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce } = site;
    const claim = yield* basket(site);
    merchant.refuse = true;
    const refused = yield* checkout.confirm(claim);
    expect(refused).toMatchObject({ status: "rejected" });
    expect(yield* checkout.confirm(claim)).toEqual(refused);
    expect(yield* balances(commerce)).toMatchObject({ map: { held: 0 }, card: { held: 0 } });
    expect((yield* commerce.site.cart(cart))?.acceptedQuoteId).toBeNull();
    expect((yield* checkout.staff("list", { status: "rejected" })).items).toHaveLength(1);
  }),
);

it.effect("a session nobody received cannot hold stock past the deadline", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce } = site;
    const claim = yield* basket(site);
    merchant.loseReply = true;
    expect(yield* checkout.confirm(claim)).toMatchObject({ status: "pending" });
    merchant.unavailable = true;
    yield* TestClock.adjust("36 minutes");
    yield* checkout.drain();
    expect(yield* balances(commerce)).toMatchObject({ map: { held: 0 }, card: { held: 0 } });
  }),
);

it.effect("a crowd of abandoned checkouts cannot delay a payment whose notice was lost", () =>
  Effect.gen(function* () {
    class Counting extends RefundingMerchant {
      reads = 0;
      override read(request: PaymentRequest, sessionId: string) {
        this.reads++;
        return super.read(request, sessionId);
      }
    }
    const provider = new Counting();
    const { checkout } = yield* storefront({ merchant: provider });
    const start = (idempotencyKey: string) =>
      ready(checkout.start({ ...recording, idempotencyKey }));
    for (let index = 0; index < 12; index++) yield* start("abandoned-" + index);
    yield* TestClock.adjust("10 minutes");
    yield* checkout.drain();
    const { checkoutId } = yield* start("live");
    provider.pay(checkoutId);
    yield* TestClock.adjust("1 minute");
    provider.reads = 0;
    yield* checkout.drain();
    expect(yield* access.has("kim", "harbour-loop")).toBe(true);
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({ status: "paid" });
    expect(provider.reads).toBe(1);
  }),
);

it.effect("two workers closing the same checkout release its holds once", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, commerce } = site;
    const claim = yield* basket(site);
    yield* ready(checkout.confirm(claim));
    yield* TestClock.adjust("36 minutes");
    yield* Effect.all([checkout.cancel(claim), checkout.drain(), checkout.cancel(claim)], {
      concurrency: "unbounded",
    });
    const changes = yield* commerce.staff.stockChanges({ variantId: "map" });
    expect(changes.map(({ kind }) => kind)).toEqual(["release", "hold", "adjustment"]);
  }),
);

it.effect("a late payment waits for new stock and then ships once", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const claim = yield* basket(site);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* checkout.cancel(claim);
    yield* count(commerce, "gone", -4);
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.drain();
    expect(yield* orders.site.byCheckout({ checkoutId }, buyer)).toBeNull();
    yield* count(commerce, "new-print", 3);
    yield* checkout.work();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "placed" });
    expect(yield* balances(commerce)).toMatchObject({ map: { onHand: 2, held: 0 } });
  }),
);

it.effect("goods from a cancelled order go to the late payment that waits for them", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const first = yield* ready(checkout.confirm(yield* basket(site)));
    merchant.pay(first.checkoutId);
    yield* checkout.webhook(merchant.notice(first.checkoutId));
    yield* checkout.work();

    const guest = { buyer: "guest:walker", cartId: "maps" };
    yield* commerce.site.saveCart({
      ...guest,
      market: "uk",
      currency: "GBP",
      revision: null,
      idempotencyKey: "maps",
      lines: [{ variantId: "map", quantity: 2 }],
      delivery: { methodId: "post", address },
    });
    const prepared = yield* commerce.site.prepare(guest);
    if (prepared.status !== "ready") throw new Error(prepared.status);
    const claim = { buyer: guest.buyer, source: "commerce", quoteId: prepared.quote.id };
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* checkout.cancel(claim);
    yield* count(commerce, "sold-out", -3);
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.work();
    expect(yield* orders.site.byCheckout({ checkoutId }, guest.buyer)).toBeNull();

    const { orderId, revision } = yield* orderFor(orders, first.checkoutId);
    yield* orders.staff.update({ orderId, revision, action: "cancel" });
    yield* checkout.work();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "placed" });
    expect(yield* balances(commerce)).toMatchObject({ map: { onHand: 0, held: 0 } });
  }),
);

it.effect(
  "a basket keeps its holds while Commerce is switched off and frees them on its return",
  () =>
    Effect.gen(function* () {
      const site = yield* shop();
      const { checkout, deploy, commerce } = site;
      const claim = yield* basket(site);
      const without = yield* deploy({
        features: ["customers", "access", "subscriptions", "orders"],
      });
      // The buyer still has a page of the release before.
      const { checkoutId } = yield* ready(checkout.confirm(claim));
      yield* TestClock.adjust("36 minutes");
      yield* without.drain();
      expect(yield* without.status({ buyer, checkoutId })).toEqual({
        checkoutId,
        status: "pending",
      });
      expect(yield* balances(commerce)).toMatchObject({ map: { held: 2 }, card: { held: 300 } });

      yield* TestClock.adjust("1 day");
      yield* checkout.drain();
      expect(yield* checkout.confirm(claim)).toEqual({ checkoutId, status: "expired" });
      expect(yield* balances(commerce)).toMatchObject({ map: { held: 0 }, card: { held: 0 } });
      expect((yield* commerce.site.cart(cart))?.acceptedQuoteId).toBeNull();
    }),
);

it.effect("an order placed late shows what was refunded while the buyer waited", () =>
  Effect.gen(function* () {
    const site = yield* shop();
    const { checkout, merchant, commerce, orders } = site;
    const claim = yield* basket(site);
    const { checkoutId } = yield* ready(checkout.confirm(claim));
    yield* checkout.cancel(claim);
    const { staff } = commerce;
    const count = Effect.fnUntraced(function* (idempotencyKey: string, delta: number) {
      const map = (yield* staff.overview()).stock[0];
      if (!map) throw new Error("Missing stock");
      const { revision } = map;
      const change = { variantId: "map", reason: "Count", revision, idempotencyKey, delta };
      yield* staff.adjustStock(change);
    });
    yield* count("gone", -5);
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.drain();
    yield* checkout.refund({ checkoutId, idempotencyKey: "sorry", amount: 220 });
    yield* checkout.drain();
    yield* count("new-print", 5);
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    yield* checkout.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({ status: "placed", refunded: 220 });
  }),
);
