import { expect, it } from "@effect/vitest";
import { sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import {
  accepted,
  audio,
  cart,
  collection,
  commerce,
  create,
  database,
  gift,
  map,
  owner,
  price,
  product,
  ready,
  release,
  saved,
  setup,
  stock,
  tax,
  variant,
  withAudio,
  type Shop,
} from "../store.ts";

const other = { ...owner, buyer: "guest:two" };
const attempt = Effect.fnUntraced(function* (buyer: string, quantity = 1, code?: string) {
  const { site } = commerce();
  yield* saved(
    site.saveCart({
      ...cart,
      buyer,
      lines: [{ ...map, quantity }],
      giftCardCode: code ?? null,
    }),
  );
  const quote = yield* ready(site.prepare({ ...owner, buyer }));
  return { buyer, quoteId: quote.id };
});

it.effect("only the buyer can review a quote before claiming stock", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    const claim = yield* attempt(owner.buyer);
    expect(yield* shop.review({ ...claim, buyer: other.buyer })).toBeNull();
    expect(yield* shop.review(claim)).toMatchObject({
      state: null,
      terms: { id: claim.quoteId, amount: 500 },
    });
    expect(yield* accepted(shop, claim)).toBeNull();
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ available: 5, held: 0 }]);
  }),
);

it.effect("an interrupted checkout reservation rolls back the cart, stock and gift holds", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const claim = yield* attempt(owner.buyer, 2, gift.code);
    const unavailable = (held: SQL) => [
      database.db.run(sql`INSERT INTO unavailable_checkouts SELECT 1 WHERE ${held}`),
    ];
    expect(yield* Effect.exit(shop.accept(claim, unavailable))).toMatchObject({ _tag: "Failure" });
    expect(yield* accepted(shop, claim)).toBeNull();
    const result = yield* shop.staff.overview();
    expect(result.stock).toMatchObject([{ onHand: 5, held: 0 }]);
    expect(result.giftCards).toMatchObject([{ balance: 300, held: 0 }]);
    expect((yield* shop.accept(claim)).status).toBe("accepted");
  }),
);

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

it.effect(
  "competing buyers cannot oversell, and a lost reply recovers the original acceptance after expiry",
  () =>
    Effect.gen(function* () {
      const shop = yield* setup();
      const claims = [yield* attempt(owner.buyer, 5), yield* attempt(other.buyer, 5)];
      const replies = yield* Effect.forEach(claims, (input) => commerce().accept(input), {
        concurrency: 2,
      });
      expect(replies.map((item) => item.status).sort()).toEqual(["accepted", "unavailable"]);
      const index = replies.findIndex((reply) => reply.status === "accepted");
      const winner = claims[index];
      if (!winner) throw new Error("No stock reserved");
      yield* TestClock.adjust("2 days");
      const retry = commerce();
      expect(yield* retry.accept(winner)).toEqual(replies[index]);
      expect((yield* retry.staff.overview()).stock).toMatchObject([
        { onHand: 5, held: 5, available: 0 },
      ]);
      expect(yield* retry.staff.stockChanges({ variantId: map.variantId })).toMatchObject([
        { kind: "hold", heldDelta: 5 },
        { kind: "adjustment", delta: 5 },
      ]);
      expect(yield* shop.site.prepare(owner.buyer === winner.buyer ? other : owner)).toEqual({
        status: "blocked",
        reason: "stock",
      });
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

const addRolls = Effect.fnUntraced(function* (staff: Shop["staff"]) {
  yield* saved(
    staff.saveVariant({ ...variant, ...create("rolled"), id: "rolled", title: "Rolled" }),
  );
  yield* saved(staff.savePrice({ ...price, ...create("roll-price"), variantId: "rolled" }));
  return yield* saved(
    staff.adjustStock({ ...stock, ...create("rolls"), variantId: "rolled", delta: 1 }),
  );
});

it.effect("a mixed sale and a partial return preserve the quantity of each physical variant", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* addRolls(shop.staff);
    const roll = { variantId: "rolled", quantity: 1 };
    yield* saved(shop.site.saveCart({ ...cart, lines: [{ ...map, quantity: 3 }, roll] }));
    const quote = yield* ready(shop.site.prepare(owner));
    const claim = { buyer: owner.buyer, quoteId: quote.id };
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    expect((yield* shop.staff.overview()).stock).toMatchObject([
      { variantId: "folded", held: 3, available: 2 },
      { variantId: "rolled", held: 1, available: 0 },
    ]);
    yield* saved(
      shop.staff.saveVariant({
        ...variant,
        revision: shop.variantRevision,
        idempotencyKey: "change-after-acceptance",
        fulfilment: { kind: "access", resource: "digital-map" },
      }),
    );
    expect(
      yield* shop.settle({ ...claim, amount: 2000, currency: "GBP", checkoutId: "sale" }),
    ).toEqual(quote);
    const returned = { quoteId: quote.id, idempotencyKey: "return-both", lines: [map, roll] };
    expect(
      yield* shop.restock({
        ...returned,
        idempotencyKey: "two-rolls",
        reason: "return",
        lines: [{ ...roll, quantity: 2 }],
      }),
    ).toEqual({ status: "conflict" });
    expect(yield* shop.restock({ ...returned, reason: "return" })).toEqual({ status: "saved" });
    expect((yield* shop.staff.overview()).stock).toMatchObject([
      { variantId: "folded", onHand: 3, held: 0 },
      { variantId: "rolled", onHand: 1, held: 0 },
    ]);
  }),
);

it.effect("a shortage on the last line prevents all other holds in the batch", () =>
  Effect.gen(function* () {
    const { staff, site, accept } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    const revision = yield* addRolls(staff);
    yield* saved(
      site.saveCart({
        ...cart,
        lines: [map, { variantId: "rolled", quantity: 1 }],
        giftCardCode: gift.code,
      }),
    );
    const quote = yield* ready(site.prepare(owner));
    yield* saved(
      staff.adjustStock({
        ...stock,
        revision,
        idempotencyKey: "out",
        variantId: "rolled",
        delta: -1,
      }),
    );
    expect(yield* accept({ buyer: owner.buyer, quoteId: quote.id })).toEqual({
      status: "unavailable",
    });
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

it.effect(
  "a new cart revision, changed fulfilment, changed collection terms and expiry each prevent a fresh acceptance",
  () =>
    Effect.gen(function* () {
      const { site, staff, accept, methodRevision, variantRevision } = yield* setup();
      const first = yield* attempt(owner.buyer);
      const revision = (yield* site.cart(owner))?.revision;
      if (!revision) throw new Error("Missing cart");
      yield* saved(site.saveCart({ ...cart, revision, idempotencyKey: "again" }));
      expect(yield* accept(first)).toEqual({ status: "changed" });
      const second = yield* ready(site.prepare(owner));
      yield* saved(
        staff.saveShipping({
          ...collection,
          revision: methodRevision,
          idempotencyKey: "relocate",
          label: "Collect at the ferry",
        }),
      );
      expect(yield* accept({ ...first, quoteId: second.id })).toEqual({ status: "unavailable" });
      const third = yield* ready(site.prepare(owner));
      yield* saved(
        staff.saveVariant({
          ...variant,
          revision: variantRevision,
          idempotencyKey: "digital",
          fulfilment: { kind: "access", resource: "digital-map" },
        }),
      );
      expect(yield* accept({ ...first, quoteId: third.id })).toEqual({ status: "unavailable" });
      const last = yield* ready(site.prepare({ ...owner, recipientId: "Alex" }));
      yield* TestClock.adjust("15 minutes");
      expect(yield* accept({ ...first, quoteId: last.id, recipientId: "Alex" })).toEqual({
        status: "expired",
      });
      expect((yield* staff.overview()).stock).toMatchObject([{ held: 0 }]);
    }),
);

it.effect("a quote stops working once staff change its tax or withdraw what it sells", () =>
  Effect.gen(function* () {
    const { staff, site, accept, taxRevision, productRevision, priceRevision } = yield* setup();
    const card = yield* saved(staff.issueGiftCard(gift));
    yield* saved(site.saveCart({ ...cart, giftCardCode: gift.code }));
    const quoted = Effect.map(ready(site.prepare(owner)), ({ id }) => ({
      buyer: owner.buyer,
      quoteId: id,
    }));
    const hidden = { idempotencyKey: "hide", active: false };
    const shown = { idempotencyKey: "show" };

    const taxed = yield* quoted;
    const rule = {
      ...tax,
      revision: taxRevision,
      idempotencyKey: "vat",
      rates: { standard: 2000 },
    };
    yield* saved(staff.saveTax(rule));
    expect(yield* accept(taxed)).toEqual({ status: "unavailable" });

    const withdrawn = yield* quoted;
    const gone = yield* saved(
      staff.saveProduct({ ...product, ...hidden, revision: productRevision }),
    );
    expect(yield* accept(withdrawn)).toEqual({ status: "unavailable" });
    yield* saved(staff.saveProduct({ ...product, ...shown, revision: gone }));

    const unpriced = yield* quoted;
    const free = yield* saved(staff.savePrice({ ...price, ...hidden, revision: priceRevision }));
    expect(yield* accept(unpriced)).toEqual({ status: "unavailable" });
    yield* saved(staff.savePrice({ ...price, ...shown, revision: free }));

    const funded = yield* quoted;
    const lost = { giftCardId: gift.id, revision: card, delta: 0, reason: "Reported lost" };
    yield* saved(staff.adjustGiftCard({ ...lost, ...hidden }));
    expect(yield* accept(funded)).toEqual({ status: "unavailable" });
    expect((yield* staff.overview()).stock).toMatchObject([{ held: 0 }]);
  }),
);

it.effect("a price that staff withdraw in one market doesn't sell there at another's", () =>
  Effect.gen(function* () {
    const { staff, site, accept, priceRevision } = yield* setup();
    yield* saved(staff.savePrice({ ...price, ...create("regional"), market: "channel" }));
    yield* saved(site.saveCart(cart));
    const { id: quoteId } = yield* ready(site.prepare(owner));
    yield* saved(
      staff.savePrice({
        ...price,
        revision: priceRevision,
        idempotencyKey: "withdraw",
        active: false,
      }),
    );
    expect(yield* accept({ buyer: owner.buyer, quoteId })).toEqual({ status: "unavailable" });
  }),
);

it.effect(
  "confirmed expiry releases once, invalidates old tabs and leaves a new purchase intact",
  () =>
    Effect.gen(function* () {
      const shop = yield* setup();
      yield* saved(shop.staff.issueGiftCard(gift));
      const first = yield* attempt(owner.buyer, 2, gift.code);
      const tab = yield* ready(shop.site.prepare(owner));
      expect((yield* shop.accept(first)).status).toBe("accepted");
      yield* TestClock.adjust("31 minutes");
      expect((yield* shop.staff.overview()).stock).toMatchObject([{ held: 2 }]);
      expect(yield* release(shop, first)).toBe(true);
      expect(yield* accepted(shop, first)).toBeNull();
      expect(yield* shop.accept(first)).toEqual({ status: "expired" });
      expect(yield* shop.accept({ ...first, quoteId: tab.id })).toEqual({ status: "expired" });
      expect(
        yield* shop.settle(
          { ...first, amount: 700, currency: "GBP", checkoutId: "old" },
          { reclaim: false },
        ),
      ).toBeNull();
      const released = yield* shop.staff.overview();
      expect(released.stock).toMatchObject([{ onHand: 5, held: 0, available: 5 }]);
      expect(released.giftCards).toMatchObject([{ balance: 300, held: 0, available: 300 }]);
      const second = yield* ready(shop.site.prepare(owner));
      expect((yield* shop.accept({ ...first, quoteId: second.id })).status).toBe("accepted");
      expect(yield* release(shop, first)).toBe(true);
      expect((yield* shop.staff.overview()).stock).toMatchObject([{ held: 2 }]);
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

it.effect(
  "repeated acceptance spends a fully funded gift card once and only after settlement",
  () =>
    Effect.gen(function* () {
      const shop = yield* setup();
      yield* saved(shop.staff.issueGiftCard({ ...gift, amount: 750 }));
      const claim = yield* attempt(owner.buyer, 1, gift.code);
      const requests = Array.from({ length: 8 }, () => commerce().accept(claim));
      const replies = yield* Effect.all(requests, { concurrency: "unbounded" });
      for (const reply of replies)
        expect(reply).toMatchObject({ status: "accepted", quote: { amount: 0, giftCard: 500 } });
      const held = yield* shop.staff.overview();
      expect(held.stock).toMatchObject([{ onHand: 5, held: 1 }]);
      expect(held.giftCards).toMatchObject([{ balance: 750, held: 500 }]);
      expect(
        yield* shop.settle({ ...claim, amount: 0, currency: "GBP", checkoutId: "credit-1" }),
      ).toMatchObject({ id: claim.quoteId });
      const paid = yield* shop.staff.overview();
      expect(paid.stock).toMatchObject([{ onHand: 4, held: 0 }]);
      expect(paid.giftCards).toMatchObject([{ balance: 250, held: 0 }]);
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

it.effect("a checkout that did not close keeps its goods and gift credit held", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const claim = yield* attempt(owner.buyer, 2, gift.code);
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    const held = yield* shop.staff.overview();
    expect(yield* release(shop, claim, sql`0`)).toBe(false);
    expect(yield* shop.staff.overview()).toEqual(held);
    expect(yield* release(shop, claim)).toBe(true);
  }),
);

it.effect(
  "confirmation of an early expiry invalidates a second still-current quote for the cart",
  () =>
    Effect.gen(function* () {
      const shop = yield* setup();
      const first = yield* attempt(owner.buyer);
      const otherTab = yield* ready(shop.site.prepare(owner));
      expect((yield* shop.accept(first)).status).toBe("accepted");
      expect(yield* release(shop, first)).toBe(true);
      expect(yield* shop.accept({ ...first, quoteId: otherTab.id })).toEqual({ status: "changed" });
      const fresh = yield* ready(shop.site.prepare(owner));
      expect((yield* shop.accept({ ...first, quoteId: fresh.id })).status).toBe("accepted");
    }),
);

it.effect(
  "closing one checkout leaves everyone else's goods held, whatever its condition says",
  () =>
    Effect.gen(function* () {
      const shop = yield* setup();
      const claims = [yield* attempt(owner.buyer), yield* attempt(other.buyer)] as const;
      for (const claim of claims) expect((yield* shop.accept(claim)).status).toBe("accepted");
      yield* release(shop, claims[0], sql`0 OR 1`);
      expect((yield* shop.review(claims[1]))?.state).toBe("held");
      expect((yield* shop.site.cart(other))?.acceptedQuoteId).toBe(claims[1].quoteId);
      expect((yield* shop.staff.overview()).stock).toMatchObject([{ onHand: 5, held: 1 }]);
    }),
);

it.effect("a late payment does not sell goods whose gift credit has gone", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    yield* saved(shop.staff.issueGiftCard(gift));
    const claim = yield* attempt(owner.buyer, 1, gift.code);
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    expect(yield* release(shop, claim)).toBe(true);
    const [card] = (yield* shop.staff.overview()).giftCards;
    if (!card) throw new Error("Missing card");
    const spent = { giftCardId: card.id, revision: card.revision, delta: -300, active: true };
    yield* saved(
      shop.staff.adjustGiftCard({ ...spent, idempotencyKey: "spent", reason: "Spent by phone" }),
    );
    const payment = { ...claim, amount: 200, currency: "GBP", checkoutId: "late" };
    expect(yield* shop.settle(payment)).toBeNull();
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ onHand: 5, held: 0 }]);
  }),
);

it.effect("a late payment does not sell goods that have gone", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    const claim = yield* attempt(owner.buyer);
    expect((yield* shop.accept(claim)).status).toBe("accepted");
    expect(yield* release(shop, claim)).toBe(true);
    const revision = (yield* shop.staff.overview()).stock[0]?.revision ?? null;
    yield* saved(shop.staff.adjustStock({ ...stock, revision, idempotencyKey: "gone", delta: -5 }));
    const payment = { ...claim, amount: 500, currency: "GBP", checkoutId: "late" };
    expect(yield* shop.settle(payment)).toBeNull();
    expect((yield* shop.staff.overview()).stock).toMatchObject([{ onHand: 0, held: 0 }]);
  }),
);
