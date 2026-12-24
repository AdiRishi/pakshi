import { expect, it } from "@effect/vitest";
import { sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import {
  accepted,
  audio,
  cart,
  commerce,
  contact,
  create,
  database,
  gift,
  map,
  owner,
  price,
  ready,
  release,
  saved,
  setup,
  stock,
  tax,
  variant,
  withAudio,
} from "../store.ts";

const other = { ...owner, buyer: "guest:two" };
const attempt = Effect.fnUntraced(function* (buyer: string, quantity = 1, code?: string) {
  const { site } = commerce();
  yield* saved(
    site.saveCart({
      ...cart,
      buyer,
      lines: [{ ...map, quantity }],
      contact,
      giftCardCode: code ?? null,
    }),
  );
  const quote = yield* ready(site.prepare({ ...owner, buyer }));
  return { buyer, quoteId: quote.id };
});

it.effect("only one of two quotes for the same cart can claim the purchase", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    const first = yield* attempt(owner.buyer);
    const second = yield* ready(shop.site.prepare(owner));
    expect(yield* accepted(shop, first)).toBeNull();
    const results = yield* Effect.all(
      [shop.accept(first), commerce().accept({ buyer: owner.buyer, quoteId: second.id })],
      { concurrency: 2 },
    );
    expect(results.map((item) => item.status).sort()).toEqual(["accepted", "conflict"]);
    const winner = results.find((item) => item.status === "accepted");
    if (!winner) throw new Error("No accepted quote");
    expect((yield* shop.site.cart(owner))?.acceptedQuoteId).toBe(winner.quote.id);
    expect((yield* shop.staff.overview()).stock).toMatchObject([
      { onHand: 5, held: 1, available: 4 },
    ]);
    expect(
      yield* shop.site.saveCart({
        ...cart,
        revision: (yield* shop.site.cart(owner))?.revision ?? null,
        idempotencyKey: "edit",
      }),
    ).toEqual({ status: "conflict" });
  }),
);

it.effect("a basket is deleted 30 days after its last change, unless it became a purchase", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    const abandoned = yield* attempt(other.buyer);
    const accepted = yield* attempt(owner.buyer);
    yield* shop.accept(accepted);
    yield* release(shop, accepted);
    yield* TestClock.adjust("29 days");
    yield* shop.deleteOldBaskets();
    expect(yield* shop.site.cart(other)).toMatchObject({ contact });
    yield* TestClock.adjust("2 days");
    yield* shop.deleteOldBaskets();
    expect(yield* shop.site.cart(other)).toBeNull();
    expect(yield* shop.review(abandoned)).toBeNull();
    // A late payment can still settle this one, until Payments forgets the checkout.
    expect(yield* shop.review(accepted)).toMatchObject({ state: "released", terms: { contact } });
    yield* shop.forget(accepted);
    yield* shop.deleteOldBaskets();
    expect(yield* shop.site.cart(owner)).toBeNull();
  }),
);

it.effect("competing buyers cannot oversell, and a retry gets the original acceptance", () =>
  Effect.gen(function* () {
    const { accept, staff } = yield* setup();
    const claims = [yield* attempt(owner.buyer, 5), yield* attempt(other.buyer, 5)];
    const replies = yield* Effect.forEach(claims, (claim) => accept(claim), { concurrency: 2 });
    expect(replies.map((item) => item.status).sort()).toEqual(["accepted", "unavailable"]);
    const index = replies.findIndex((reply) => reply.status === "accepted");
    const winner = claims[index];
    if (!winner) throw new Error("No stock reserved");
    yield* TestClock.adjust("2 days");
    expect(yield* accept(winner)).toEqual(replies[index]);
    expect((yield* staff.overview()).stock).toMatchObject([{ onHand: 5, held: 5, available: 0 }]);
  }),
);

it.effect("two buyers spending the same gift card can hold only one balance and one unit", () =>
  Effect.gen(function* () {
    const { staff } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    const first = yield* attempt(owner.buyer, 1, gift.code);
    const second = yield* attempt(other.buyer, 1, gift.code);
    const results = yield* Effect.forEach([first, second], (claim) => commerce().accept(claim), {
      concurrency: 2,
    });
    expect(results.map((result) => result.status).sort()).toEqual(["accepted", "unavailable"]);
    const balances = yield* staff.overview();
    expect(balances.stock).toMatchObject([{ onHand: 5, held: 1, available: 4 }]);
    expect(balances.giftCards).toMatchObject([{ balance: 300, held: 300, available: 0 }]);
  }),
);

it.effect("a purchase holds everything it needs or nothing", () =>
  Effect.gen(function* () {
    const { staff, site, accept } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    const roll = { variantId: "rolled", quantity: 1 };
    yield* saved(staff.saveVariant({ ...variant, ...create("rolled"), id: roll.variantId }));
    yield* saved(staff.savePrice({ ...price, ...create("roll-price"), variantId: roll.variantId }));
    const rolls = { ...stock, ...create("rolls"), variantId: roll.variantId, delta: 1 };
    const revision = yield* saved(staff.adjustStock(rolls));
    yield* saved(site.saveCart({ ...cart, lines: [map, roll], giftCardCode: gift.code }));
    const quote = yield* ready(site.prepare(owner));
    const claim = { buyer: owner.buyer, quoteId: quote.id };
    const free = yield* staff.overview();
    const failed = (held: SQL) => [
      database.db.run(sql`INSERT INTO unavailable_checkouts SELECT 1 WHERE ${held}`),
    ];
    expect(yield* Effect.exit(accept(claim, failed))).toMatchObject({ _tag: "Failure" });
    expect(yield* staff.overview()).toEqual(free);

    yield* saved(staff.adjustStock({ ...rolls, revision, idempotencyKey: "out", delta: -1 }));
    expect(yield* accept(claim)).toEqual({ status: "unavailable" });
    const result = yield* staff.overview();
    expect(result.stock).toMatchObject([
      { available: 5, held: 0 },
      { available: 0, held: 0 },
    ]);
    expect(result.giftCards).toMatchObject([{ available: 300, held: 0 }]);
    expect((yield* site.cart(owner))?.acceptedQuoteId).toBeNull();
  }),
);

it.effect("only the buyer can accept, retrieve, settle or release a purchase", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    const claim = yield* attempt(owner.buyer);
    const stranger = { ...claim, buyer: other.buyer };
    expect(yield* shop.accept(stranger)).toEqual({ status: "missing" });
    expect(yield* shop.review(claim)).toMatchObject({ state: null });
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    expect(yield* shop.accept(stranger)).toEqual({ status: "missing" });
    expect(yield* accepted(shop, stranger)).toBeNull();
    expect(
      yield* shop.settle({ ...stranger, amount: 500, currency: "GBP", checkoutId: "check" }),
    ).toBeNull();
    expect(yield* shop.review(claim)).toMatchObject({ state: "held" });
    expect(yield* release(shop, stranger)).toBe(false);
    expect((yield* accepted(shop, claim))?.id).toEqual(claim.quoteId);
  }),
);

it.effect("quote acceptance honours the agreed price and rechecks the verified recipient", () =>
  Effect.gen(function* () {
    const { staff, site, accept, priceRevision } = yield* setup();
    yield* withAudio(staff);
    yield* saved(site.saveCart({ ...cart, lines: [map, audio] }));
    const quote = yield* ready(site.prepare({ ...owner, recipientId: "listener" }));
    const claim = { buyer: owner.buyer, quoteId: quote.id };
    yield* saved(
      staff.savePrice({
        ...price,
        revision: priceRevision,
        idempotencyKey: "price-change",
        amount: 900,
      }),
    );
    expect(yield* accept(claim)).toEqual({ status: "changed" });
    expect(yield* accept({ ...claim, recipientId: "someone-else" })).toEqual({ status: "changed" });
    expect(yield* accept({ ...claim, recipientId: "listener" })).toEqual({
      status: "accepted",
      quote,
    });
    expect(quote.amount).toBe(1300);
  }),
);

it.effect("a quote ends with its review time, or once the cart or what it sells has changed", () =>
  Effect.gen(function* () {
    const { staff, site, accept, taxRevision, priceRevision } = yield* setup();
    const card = yield* saved(staff.issueGiftCard(gift));
    const funded = { ...cart, giftCardCode: gift.code };
    const revision = yield* saved(site.saveCart(funded));
    const quoted = Effect.map(ready(site.prepare(owner)), ({ id }) => ({
      buyer: owner.buyer,
      quoteId: id,
    }));
    const edited = yield* quoted;
    yield* saved(site.saveCart({ ...funded, revision, idempotencyKey: "again" }));
    expect(yield* accept(edited)).toEqual({ status: "changed" });

    const taxed = yield* quoted;
    const vat = { revision: taxRevision, idempotencyKey: "vat", rates: { standard: 2000 } };
    yield* saved(staff.saveTax({ ...tax, ...vat }));
    expect(yield* accept(taxed)).toEqual({ status: "unavailable" });

    const withdrawn = yield* quoted;
    const hidden = { ...price, revision: priceRevision, idempotencyKey: "hide", active: false };
    const gone = yield* saved(staff.savePrice(hidden));
    expect(yield* accept(withdrawn)).toEqual({ status: "unavailable" });
    yield* saved(staff.savePrice({ ...price, revision: gone, idempotencyKey: "show" }));

    const late = yield* quoted;
    const spent = yield* quoted;
    const lost = { giftCardId: gift.id, revision: card, delta: 0, reason: "Reported lost" };
    yield* saved(staff.adjustGiftCard({ ...lost, idempotencyKey: "lost", active: false }));
    expect(yield* accept(spent)).toEqual({ status: "unavailable" });
    yield* TestClock.adjust("15 minutes");
    expect(yield* accept(late)).toEqual({ status: "expired" });
    expect((yield* staff.overview()).stock).toMatchObject([{ held: 0 }]);
  }),
);

it.effect("only a closed checkout gives back its own goods and gift credit, once", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const first = yield* attempt(owner.buyer, 2, gift.code);
    const neighbour = yield* attempt(other.buyer);
    for (const claim of [first, neighbour])
      expect((yield* shop.accept(claim)).status).toBe("accepted");
    yield* TestClock.adjust("31 minutes");
    expect(yield* release(shop, first, sql`0`)).toBe(false);
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ held: 3 }]);

    // A condition with an OR must not reach the other checkout.
    expect(yield* release(shop, first, sql`0 OR 1`)).toBe(true);
    expect((yield* shop.review(neighbour))?.state).toBe("held");
    const released = yield* shop.staff.overview();
    expect(released.stock).toMatchObject([{ onHand: 5, held: 1 }]);
    expect(released.giftCards).toMatchObject([{ balance: 300, held: 0 }]);
    expect(yield* shop.accept(first)).toEqual({ status: "expired" });

    const second = yield* ready(shop.site.prepare(owner));
    expect((yield* shop.accept({ ...first, quoteId: second.id })).status).toBe("accepted");
    yield* release(shop, first);
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ held: 3 }]);
  }),
);

it.effect("only a matching verified payment spends a hold, even after the review deadline", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const claim = yield* attempt(owner.buyer, 2, gift.code);
    const payment = { ...claim, amount: 700, currency: "GBP", checkoutId: "checkout-1" };
    expect(yield* shop.settle(payment)).toBeNull();
    const receipt = yield* shop.accept(claim);
    if (receipt.status !== "accepted") throw new Error(receipt.status);
    for (const change of [{ amount: 701 }, { currency: "USD" }]) {
      expect(yield* shop.settle({ ...payment, ...change })).toBeNull();
      expect(yield* shop.review(claim)).toMatchObject({ state: "held" });
    }
    yield* TestClock.adjust("1 day");
    const replies = yield* Effect.all([shop.settle(payment), shop.settle(payment)], {
      concurrency: 2,
    });
    expect(replies).toEqual([receipt.quote, receipt.quote]);
    expect(yield* shop.settle({ ...payment, checkoutId: "other" })).toBeNull();
    expect(yield* release(shop, claim)).toBe(false);
    const result = yield* shop.staff.overview();
    expect(result.stock).toMatchObject([{ onHand: 3, held: 0, available: 3 }]);
    expect(result.giftCards).toMatchObject([{ balance: 0, held: 0, available: 0 }]);
    expect(yield* shop.staff.giftChanges({ giftCardId: gift.id })).toMatchObject([
      { kind: "sale", delta: -300, heldDelta: -300 },
      { kind: "hold", delta: 0, heldDelta: 300 },
      { kind: "issue", delta: 300, heldDelta: 0 },
    ]);
  }),
);

it.effect("one verified checkout cannot settle two independently accepted quotes", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    const first = yield* attempt(owner.buyer);
    const second = yield* attempt(other.buyer);
    for (const claim of [first, second])
      expect((yield* shop.accept(claim)).status).toBe("accepted");
    const payment = { checkoutId: "one-payment", amount: 500, currency: "GBP" };
    const results = yield* Effect.forEach(
      [first, second],
      (item) => shop.settle({ ...item, ...payment }),
      { concurrency: 2 },
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((yield* shop.staff.overview()).stock).toMatchObject([
      { onHand: 4, held: 1, available: 3 },
    ]);
  }),
);

it.effect("staff cannot remove held stock or credit, even with the current revisions", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const claim = yield* attempt(owner.buyer, 4, gift.code);
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    const held = yield* shop.staff.overview();
    const units = held.stock[0];
    const card = held.giftCards[0];
    if (!units || !card) throw new Error("Missing balances");
    expect(
      yield* shop.staff.adjustStock({
        ...stock,
        revision: units.revision,
        idempotencyKey: "damage",
        delta: -2,
      }),
    ).toEqual({ status: "conflict" });
    expect(
      yield* shop.staff.adjustGiftCard({
        revision: card.revision,
        giftCardId: card.id,
        idempotencyKey: "correction",
        delta: -1,
        active: true,
        reason: "Correction",
      }),
    ).toEqual({ status: "conflict" });
    expect(yield* shop.staff.overview()).toEqual(held);
  }),
);

it.effect("a payment racing an expiry takes the goods and credit exactly once", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const claim = yield* attempt(owner.buyer, 2, gift.code);
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    const payment = { ...claim, checkoutId: "checkout", amount: 700, currency: "GBP" };
    const [paid] = yield* Effect.all([shop.settle(payment), release(shop, claim)], {
      concurrency: 2,
    });
    expect(paid?.id).toBe(claim.quoteId);
    expect(yield* shop.settle(payment)).toEqual(paid);
    const balances = yield* shop.staff.overview();
    expect(balances.stock).toMatchObject([{ held: 0, onHand: 3 }]);
    expect(balances.giftCards).toMatchObject([{ held: 0, balance: 0 }]);
  }),
);

it.effect("a late payment sells neither goods nor gift credit that have gone", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const claim = yield* attempt(owner.buyer, 1, gift.code);
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    expect(yield* release(shop, claim)).toBe(true);
    const [card] = (yield* shop.staff.overview()).giftCards;
    if (!card) throw new Error("Missing card");
    const spent = { giftCardId: card.id, active: true, reason: "Spent by phone" };
    const revision = yield* saved(
      shop.staff.adjustGiftCard({
        ...spent,
        revision: card.revision,
        idempotencyKey: "spent",
        delta: -300,
      }),
    );
    const payment = { ...claim, amount: 200, currency: "GBP", checkoutId: "late" };
    expect(yield* shop.settle(payment)).toBeNull();
    yield* saved(
      shop.staff.adjustGiftCard({ ...spent, revision, idempotencyKey: "back", delta: 300 }),
    );
    const units = (yield* shop.staff.overview()).stock[0]?.revision ?? null;
    const sold = { ...stock, revision: units, idempotencyKey: "gone", delta: -5 };
    yield* saved(shop.staff.adjustStock(sold));
    expect(yield* shop.settle(payment)).toBeNull();
    const result = yield* shop.staff.overview();
    expect(result.stock).toMatchObject([{ onHand: 0, held: 0 }]);
    expect(result.giftCards).toMatchObject([{ balance: 300, held: 0 }]);
  }),
);
