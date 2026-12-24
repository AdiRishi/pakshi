import { expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import * as TestClock from "effect/testing/TestClock";

import {
  address,
  audio,
  cart,
  commerce,
  create,
  gift,
  map,
  owner,
  price,
  ready,
  saved,
  setup,
  shipping,
  stock,
  tax,
  uk,
  variant,
  withAudio,
} from "../store.ts";

it.effect("each cart edit recomputes guest, recipient and address requirements", () =>
  Effect.gen(function* () {
    const { staff, site } = yield* setup();
    yield* withAudio(staff);
    yield* saved(staff.saveShipping(shipping));
    const mixed = { ...cart, lines: [map, audio], delivery: { methodId: shipping.id } };
    const revision = yield* saved(site.saveCart(mixed));
    expect(yield* site.prepare(owner)).toEqual({
      status: "incomplete",
      requirements: ["recipient", "address"],
    });
    const listener = { ...owner, recipientId: "customer-42" };
    expect(yield* site.prepare(listener)).toEqual({
      status: "incomplete",
      requirements: ["address"],
    });
    const next = yield* saved(
      site.saveCart({
        ...mixed,
        revision,
        idempotencyKey: "address",
        delivery: { ...mixed.delivery, address },
      }),
    );
    const quote = yield* ready(site.prepare(listener));
    expect(quote).toMatchObject({
      amount: 1550,
      recipientId: "customer-42",
      delivery: { kind: "shipping", address },
      lines: [
        { fulfilment: { kind: "physical" }, unitPrice: 500 },
        { fulfilment: { kind: "access", resource: "harbour-loop" }, unitPrice: 800 },
      ],
    });
    const onlyAudio = yield* saved(
      site.saveCart({ ...mixed, revision: next, idempotencyKey: "listen", lines: [audio] }),
    );
    expect(yield* ready(site.prepare(listener))).toMatchObject({
      delivery: null,
      shipping: 0,
      amount: 800,
    });
    yield* saved(site.saveCart({ ...cart, revision: onlyAudio, idempotencyKey: "collect" }));
    expect(yield* ready(site.prepare(owner))).toMatchObject({
      amount: 500,
      recipientId: null,
      delivery: { kind: "collection", label: "Collect at the clock tower" },
    });
  }),
);

it.effect("a guest cannot read or overwrite another cart by knowing its ID and revision", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    const revision = yield* saved(site.saveCart(cart));
    const other = { ...owner, buyer: "guest:other" };
    expect(yield* site.cart(other)).toBeNull();
    expect(yield* site.prepare(other)).toEqual({ status: "blocked", reason: "missing" });
    expect(yield* site.saveCart({ ...cart, ...other, revision, lines: [] })).toEqual({
      status: "conflict",
    });
    expect((yield* site.cart(owner))?.lines).toEqual([map]);
  }),
);

it.effect("a blank optional field keeps the applied gift card until the buyer removes it", () =>
  Effect.gen(function* () {
    const { site, staff } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    const revision = yield* saved(site.saveCart({ ...cart, giftCardCode: gift.code }));
    const changed = yield* saved(
      site.saveCart({
        ...cart,
        revision,
        idempotencyKey: "no-discount",
        discountCode: undefined,
        giftCardCode: undefined,
      }),
    );
    expect(yield* ready(site.prepare(owner))).toMatchObject({ amount: 200, giftCard: 300 });
    yield* saved(
      site.saveCart({ ...cart, revision: changed, idempotencyKey: "clear", giftCardCode: null }),
    );
    expect(yield* ready(site.prepare(owner))).toMatchObject({ amount: 500, giftCard: 0 });
  }),
);

const guest = { ...owner, buyer: "guest:session-1" };
const basket = { ...cart, ...guest };

it.effect("moving a guest cart carries the card and address once and closes the old quote", () =>
  Effect.gen(function* () {
    const { staff, site, accept } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    yield* saved(staff.saveShipping(shipping));
    const delivery = { methodId: shipping.id, address };
    const revision = yield* saved(site.saveCart({ ...basket, delivery, giftCardCode: gift.code }));
    const quote = yield* ready(site.prepare(guest));
    const account = { buyer: "user:casey", cartId: cart.cartId };
    const claim = { ...account, guest: guest.buyer, revision };
    const moved = yield* saved(site.claimCart(claim));
    expect(yield* ready(site.prepare(account))).toMatchObject({
      amount: 450,
      giftCard: 300,
      delivery: { address },
    });
    expect(yield* site.cart(guest)).toMatchObject({ lines: [], hasGiftCard: false });
    expect(yield* site.cart(guest)).not.toHaveProperty("delivery");
    expect(yield* accept({ buyer: guest.buyer, quoteId: quote.id })).toEqual({ status: "changed" });
    expect(yield* site.claimCart({ ...claim, buyer: "user:kim" })).toEqual({ status: "conflict" });
    const edit = { ...cart, ...account, lines: [], revision: moved, idempotencyKey: "clear" };
    const updated = yield* saved(site.saveCart(edit));
    expect(yield* saved(site.claimCart(claim))).toBe(moved);
    expect(yield* site.cart(account)).toMatchObject({ revision: updated, lines: [] });
  }),
);

it.effect("only the cart that the guest reviewed can move, and never over another cart", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    const account = { buyer: "user:casey", cartId: cart.cartId };
    const conflict = { status: "conflict" };
    const first = yield* saved(site.saveCart(basket));
    const claim = { ...account, guest: guest.buyer };
    const edit = { ...basket, revision: first, idempotencyKey: "edit" };
    const revision = yield* saved(site.saveCart(edit));
    expect(yield* site.claimCart({ ...claim, revision: first })).toEqual(conflict);

    yield* saved(site.saveCart({ ...cart, ...account }));
    expect(yield* site.claimCart({ ...claim, revision })).toEqual(conflict);
    expect((yield* site.cart(guest))?.lines).toEqual([map]);

    const empty = { ...basket, revision, idempotencyKey: "empty", lines: [] };
    const cleared = yield* saved(site.saveCart(empty));
    const other = { ...claim, buyer: "user:kim", revision: cleared };
    expect(yield* site.claimCart(other)).toEqual(conflict);
    expect(yield* site.cart({ ...account, buyer: "user:kim" })).toBeNull();
  }),
);

it.effect("two buyers who send the same key each get their own answer", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    const buyers = ["user:ash", "user:zoe"];
    const save = (buyer: string) => saved(site.saveCart({ ...cart, buyer }));
    const revisions = yield* Effect.forEach(buyers, save);
    expect(new Set(revisions).size).toBe(2);
    expect(yield* Effect.forEach(buyers, save)).toEqual(revisions);
  }),
);

it.effect("a guest who has already started paying keeps the original purchase", () =>
  Effect.gen(function* () {
    const { site, accept } = yield* setup();
    const revision = yield* saved(site.saveCart(basket));
    const quote = yield* ready(site.prepare(guest));
    const purchase = { buyer: guest.buyer, quoteId: quote.id };
    expect((yield* accept(purchase)).status).toBe("accepted");
    const account = { buyer: "user:casey", cartId: cart.cartId };
    expect(yield* site.claimCart({ ...account, guest: guest.buyer, revision })).toEqual({
      status: "conflict",
    });
    expect(yield* site.cart(account)).toBeNull();
    expect(yield* site.cart(guest)).toMatchObject({ acceptedQuoteId: quote.id });
  }),
);

it.effect("a lost cart reply cannot overwrite a later edit or replay with different lines", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    const revision = yield* saved(site.saveCart(cart));
    const removed = { ...cart, revision, idempotencyKey: "remove", lines: [] };
    const next = yield* saved(site.saveCart(removed));
    expect(yield* site.saveCart(cart)).toEqual({ status: "saved", revision });
    expect(yield* site.saveCart({ ...removed, lines: [map] })).toEqual({ status: "conflict" });
    expect(yield* site.saveCart({ ...cart, revision, idempotencyKey: "stale" })).toEqual({
      status: "conflict",
    });
    expect(yield* site.cart(owner)).toMatchObject({ revision: next, lines: [] });
    expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "empty" });
  }),
);

it.effect("the shop rejects duplicate variants, forged prices and fractional quantities", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    for (const lines of [[map, map], [{ ...map, unitPrice: 1 }], [{ ...map, quantity: 0.5 }]]) {
      expect(yield* site.saveCart({ ...cart, lines })).toEqual({ status: "invalid" });
    }
    expect(yield* site.cart(owner)).toBeNull();
  }),
);

it.effect(
  "a quote retry keeps its price, a fresh calculation sees the new price, and neither holds stock",
  () =>
    Effect.gen(function* () {
      const { staff, site, priceRevision } = yield* setup();
      yield* saved(site.saveCart(cart));
      const request = { ...owner, idempotencyKey: "tab-1" };
      const [first, second] = yield* Effect.all(
        [ready(site.prepare(request)), ready(site.prepare(request))],
        { concurrency: 2 },
      );
      expect(first).toEqual(second);
      yield* saved(
        staff.savePrice({
          ...price,
          amount: 800,
          revision: priceRevision,
          idempotencyKey: "new-price",
        }),
      );
      expect(yield* ready(site.prepare(request))).toEqual(first);
      expect(first.amount).toBe(500);
      expect((yield* ready(site.prepare(owner))).amount).toBe(800);
      expect((yield* staff.overview()).stock).toMatchObject([{ held: 0, available: 5 }]);
    }),
);

it.effect(
  "a registered quantity discount, promotion, taxable postage and gift credit round to final minor units",
  () =>
    Effect.gen(function* () {
      const { staff, taxRevision } = yield* setup();
      yield* withAudio(staff);
      yield* saved(staff.issueGiftCard(gift));
      yield* saved(
        staff.saveTax({
          ...tax,
          revision: taxRevision,
          idempotencyKey: "vat",
          rates: { standard: 1250 },
          taxShipping: true,
        }),
      );
      yield* saved(staff.saveShipping(shipping));
      yield* saved(
        staff.saveDiscount({
          ...uk,
          ...create("walkers"),
          code: "CLUB",
          label: "Walkers",
          active: true,
          minimumSubtotal: 2000,
          benefit: { kind: "percent", basisPoints: 1000 },
        }),
      );
      const { site } = commerce({
        folded: async ({ quantity, customerId }) =>
          quantity >= 3 && customerId === "club-member"
            ? { label: "Group rate", percentOff: 15 }
            : null,
      });
      const revision = yield* saved(
        site.saveCart({
          ...cart,
          lines: [{ ...map, quantity: 3 }, audio],
          giftCardCode: gift.code,
          discountCode: "CLUB",
          delivery: { methodId: shipping.id, address },
        }),
      );
      const quote = yield* ready(
        site.prepare({ ...owner, recipientId: "listener", customerId: "club-member" }),
      );
      expect(quote).toMatchObject({
        subtotal: 2300,
        lines: [
          { discount: 225, discountLabel: "Group rate", promotion: 128, tax: 143, total: 1290 },
          { discount: 0, promotion: 80, tax: 90, total: 810 },
        ],
        promotion: { code: "CLUB", label: "Walkers", amount: 208 },
        discount: 433,
        shipping: 250,
        shippingTax: 31,
        tax: 264,
        giftCard: 300,
        amount: 2081,
      });
      expect((yield* staff.overview()).giftCards).toMatchObject([{ balance: 300, held: 0 }]);
      expect(yield* site.cart(owner)).not.toHaveProperty("giftCardCode");
      const retained = yield* saved(
        site.saveCart({ ...cart, idempotencyKey: "keep-credit", revision }),
      );
      expect(yield* ready(site.prepare(owner))).toMatchObject({ giftCard: 300, amount: 263 });
      yield* saved(
        site.saveCart({
          ...cart,
          idempotencyKey: "clear-credit",
          revision: retained,
          giftCardCode: null,
        }),
      );
      expect(yield* ready(site.prepare(owner))).toMatchObject({ giftCard: 0, amount: 563 });
    }),
);

it.effect("a failed or invalid discount never charges full price and the buyer can retry", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    yield* saved(site.saveCart(cart));
    const broken = commerce({
      folded: () => {
        throw new Error("offline");
      },
    });
    const invalid = commerce({ folded: () => ({ label: "Group rate", percentOff: 101 }) });
    for (const shop of [broken, invalid])
      expect(yield* shop.site.prepare(owner)).toEqual({ status: "blocked", reason: "hook" });
    const retry = commerce({ folded: () => ({ label: "Group rate", percentOff: 15 }) });
    expect(yield* ready(retry.site.prepare(owner))).toMatchObject({ discount: 75, amount: 425 });
  }),
);

it.effect(
  "a quote needs explicit tax and a shipping method valid for the destination country",
  () =>
    Effect.gen(function* () {
      const { site, staff } = yield* setup();
      const market = "islands";
      yield* saved(staff.savePrice({ ...price, ...create("island-price"), market }));
      const revision = yield* saved(
        site.saveCart({
          ...owner,
          ...create("islands"),
          ...uk,
          market,
          lines: [map],
        }),
      );
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "tax" });
      yield* saved(
        staff.saveTax({
          ...tax,
          ...create("island-tax"),
          market,
          mode: "inclusive",
          rates: { standard: 2000 },
        }),
      );
      expect(yield* site.prepare(owner)).toEqual({
        status: "incomplete",
        requirements: ["delivery"],
      });
      yield* saved(staff.saveShipping({ ...shipping, market, freeAbove: 500 }));
      const next = yield* saved(
        site.saveCart({
          ...cart,
          market,
          revision,
          idempotencyKey: "abroad",
          delivery: { methodId: shipping.id, address: { ...address, country: "DE" } },
        }),
      );
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "delivery" });
      yield* saved(
        site.saveCart({
          ...cart,
          market,
          revision: next,
          idempotencyKey: "local",
          delivery: { methodId: shipping.id, address },
        }),
      );
      expect(yield* ready(site.prepare(owner))).toMatchObject({
        amount: 500,
        tax: 83,
        shipping: 0,
      });
    }),
);

it.effect(
  "expired promotions and invalid gift cards block calculation instead of being silently dropped",
  () =>
    Effect.gen(function* () {
      const { site, staff } = yield* setup();
      yield* saved(
        staff.saveDiscount({
          ...uk,
          ...create("sale"),
          code: "SALE",
          active: true,
          label: "Sale",
          minimumSubtotal: 500,
          benefit: { kind: "fixed", amount: 75 },
          endsAt: 60_000,
        }),
      );
      const revision = yield* saved(site.saveCart({ ...cart, discountCode: "SALE" }));
      expect((yield* ready(site.prepare(owner))).amount).toBe(425);
      yield* TestClock.adjust("1 minute");
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "discount" });
      yield* saved(
        site.saveCart({ ...cart, revision, idempotencyKey: "credit", giftCardCode: gift.code }),
      );
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "giftCard" });
      yield* saved(staff.issueGiftCard({ ...gift, currency: "USD" }));
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "giftCard" });
    }),
);

it.effect("overflowing a line or the final charge cannot produce a rounded payable amount", () =>
  Effect.gen(function* () {
    const { site, staff, priceRevision, taxRevision } = yield* setup();
    yield* saved(
      staff.savePrice({
        ...price,
        revision: priceRevision,
        idempotencyKey: "large",
        amount: Number.MAX_SAFE_INTEGER,
      }),
    );
    const revision = yield* saved(site.saveCart({ ...cart, lines: [{ ...map, quantity: 2 }] }));
    expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "amount" });
    yield* saved(site.saveCart({ ...cart, revision, idempotencyKey: "one" }));
    yield* saved(
      staff.saveTax({
        ...tax,
        revision: taxRevision,
        idempotencyKey: "taxable",
        rates: { standard: 1 },
      }),
    );
    expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "amount" });
  }),
);

it.effect("a personal discount belongs to the customer it was worked out for", () =>
  Effect.gen(function* () {
    const { staff } = yield* setup();
    yield* withAudio(staff);
    const { site, accept } = commerce({
      audio: ({ customerId }) =>
        customerId === "member" ? { percentOff: 25, label: "Member" } : null,
    });
    yield* saved(site.saveCart({ ...cart, lines: [audio] }));
    const newcomer = yield* ready(site.prepare({ ...owner, recipientId: "newcomer" }));
    expect(newcomer.amount).toBe(800);
    const request = { ...owner, idempotencyKey: "member-quote", recipientId: "member" };
    const member = yield* ready(site.prepare(request));
    expect(member).toMatchObject({ recipientId: "member", amount: 600 });
    const changed = { ...request, recipientId: "newcomer" };
    expect(yield* site.prepare(changed)).toEqual({ status: "blocked", reason: "changed" });
    const claim = { buyer: owner.buyer, recipientId: "member", quoteId: member.id };
    const elsewhere = { buyer: owner.buyer, customerId: "member", quoteId: member.id };
    expect(yield* accept(elsewhere)).toEqual({ status: "changed" });
    expect(yield* accept({ ...claim, customerId: "newcomer" })).toEqual({ status: "changed" });
    expect(yield* accept(claim)).toEqual({ status: "accepted", quote: member });
  }),
);

function pauseDiscount() {
  const calculating = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const { site } = commerce({
    folded: async () => {
      calculating.resolve();
      await resume.promise;
      return { label: "Group", percentOff: 10 };
    },
  });
  return { site, calculating: calculating.promise, resume: resume.resolve };
}

it.effect("a delayed discount cannot issue a quote for a cart the buyer has since edited", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    const revision = yield* saved(site.saveCart(cart));
    const paused = pauseDiscount();
    const request = { ...owner, idempotencyKey: "one-review" };
    const preparation = yield* Effect.forkChild(paused.site.prepare(request));
    yield* Effect.promise(() => paused.calculating);
    yield* saved(
      site.saveCart({ ...cart, revision, idempotencyKey: "two", lines: [{ ...map, quantity: 2 }] }),
    );
    paused.resume();
    expect(yield* Fiber.join(preparation)).toEqual({ status: "blocked", reason: "changed" });
    expect((yield* ready(paused.site.prepare(request))).amount).toBe(900);
  }),
);

it.effect("a preparation key belongs to one cart, as it was, and one customer", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    const revision = yield* saved(site.saveCart(cart));
    const changed = { status: "blocked", reason: "changed" };
    const request = { ...owner, idempotencyKey: "review", customerId: "member" };
    yield* ready(site.prepare(request));
    expect(yield* site.prepare({ ...request, recipientId: "member" })).toEqual(changed);
    expect(yield* site.prepare({ ...request, customerId: "someone-else" })).toEqual(changed);
    const second = { ...cart, cartId: "second", idempotencyKey: "second" };
    yield* saved(site.saveCart(second));
    expect(yield* site.prepare({ ...request, cartId: "second" })).toEqual(changed);
    yield* saved(site.saveCart({ ...cart, revision, idempotencyKey: "same-again" }));
    expect(yield* site.prepare(request)).toEqual(changed);
    const later = { ...request, idempotencyKey: "later" };
    yield* ready(site.prepare(later));
    yield* TestClock.adjust("15 minutes");
    expect(yield* site.prepare(later)).toEqual(changed);
  }),
);

it.effect("a delayed discount cannot issue a quote for a cart that has just been bought", () =>
  Effect.gen(function* () {
    const { site, accept } = yield* setup();
    yield* saved(site.saveCart(cart));
    const quote = yield* ready(site.prepare(owner));
    const paused = pauseDiscount();
    const preparation = yield* Effect.forkChild(paused.site.prepare(owner));
    yield* Effect.promise(() => paused.calculating);
    expect((yield* accept({ buyer: owner.buyer, quoteId: quote.id })).status).toBe("accepted");
    paused.resume();
    expect(yield* Fiber.join(preparation)).toEqual({ status: "blocked", reason: "changed" });
  }),
);

it.effect(
  "a code that staff switched off, or that belongs to another market, takes nothing off",
  () =>
    Effect.gen(function* () {
      const { site, staff } = yield* setup();
      const code = {
        ...uk,
        ...create("walkers"),
        code: "CLUB",
        label: "Walkers",
        active: true,
        minimumSubtotal: 0,
        benefit: { kind: "fixed", amount: 75 },
      } as const;
      const revision = yield* saved(staff.saveDiscount(code));
      yield* saved(
        staff.saveDiscount({ ...code, ...create("abroad"), market: "channel", code: "ABROAD" }),
      );
      const first = yield* saved(site.saveCart({ ...cart, discountCode: "CLUB" }));
      expect((yield* ready(site.prepare(owner))).amount).toBe(425);
      yield* saved(staff.saveDiscount({ ...code, revision, idempotencyKey: "off", active: false }));
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "discount" });
      yield* saved(
        site.saveCart({
          ...cart,
          revision: first,
          idempotencyKey: "abroad",
          discountCode: "ABROAD",
        }),
      );
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "discount" });
    }),
);

it.effect("a quote ends with the gift card that helps to pay for it", () =>
  Effect.gen(function* () {
    const { accept, site, staff } = yield* setup();
    yield* saved(staff.issueGiftCard({ ...gift, expiresAt: 5 * 60_000 }));
    yield* saved(site.saveCart({ ...cart, giftCardCode: gift.code }));
    const quote = yield* ready(site.prepare(owner));
    yield* TestClock.adjust("6 minutes");
    expect(yield* accept({ buyer: owner.buyer, quoteId: quote.id })).toEqual({
      status: "expired",
    });
  }),
);

it.effect("a gift card that expires during calculation cannot fund a new quote", () =>
  Effect.gen(function* () {
    const { staff, site } = yield* setup();
    yield* saved(staff.issueGiftCard({ ...gift, expiresAt: 1000 }));
    yield* saved(site.saveCart({ ...cart, giftCardCode: gift.code }));
    const paused = pauseDiscount();
    const preparation = yield* Effect.forkChild(paused.site.prepare(owner));
    yield* Effect.promise(() => paused.calculating);
    yield* TestClock.adjust("1 second");
    paused.resume();
    expect(yield* Fiber.join(preparation)).toEqual({ status: "blocked", reason: "giftCard" });
  }),
);

it.effect("a printed map is zero-rated and a recording is not, in the same basket", () =>
  Effect.gen(function* () {
    const { site, staff, taxRevision, variantRevision } = yield* setup();
    yield* withAudio(staff);
    yield* saved(
      staff.saveVariant({
        ...variant,
        revision: variantRevision,
        idempotencyKey: "book-rate",
        taxClass: "zero",
      }),
    );
    yield* saved(
      staff.saveTax({
        ...tax,
        revision: taxRevision,
        idempotencyKey: "vat",
        mode: "inclusive",
        rates: { standard: 2000, zero: 0 },
        taxShipping: true,
      }),
    );
    yield* saved(staff.saveShipping(shipping));
    yield* saved(
      staff.saveDiscount({
        ...uk,
        ...create("tenth"),
        code: "TENTH",
        label: "Ten percent",
        active: true,
        minimumSubtotal: 0,
        benefit: { kind: "percent", basisPoints: 1000 },
      }),
    );
    yield* saved(
      site.saveCart({
        ...cart,
        lines: [{ ...map, quantity: 2 }, audio],
        discountCode: "TENTH",
        delivery: { methodId: shipping.id, address },
      }),
    );
    expect(yield* ready(site.prepare({ ...owner, recipientId: "listener" }))).toMatchObject({
      lines: [
        { variantId: "folded", taxClass: "zero", rateBps: 0, promotion: 100, tax: 0, total: 900 },
        {
          variantId: "audio",
          taxClass: "standard",
          rateBps: 2000,
          promotion: 80,
          tax: 120,
          total: 720,
        },
      ],
      shipping: 250,
      // Only the zero-rated map is posted, so its postage is zero-rated too.
      shippingTax: 0,
      tax: 120,
      amount: 1870,
    });
  }),
);

it.effect("postage carries the tax of the goods it delivers, in proportion", () =>
  Effect.gen(function* () {
    const { site, staff, taxRevision } = yield* setup();
    yield* saved(
      staff.saveVariant({ ...variant, ...create("cards"), id: "cards", taxClass: "zero" }),
    );
    yield* saved(
      staff.savePrice({ ...price, ...create("cards-price"), variantId: "cards", amount: 1500 }),
    );
    yield* saved(staff.adjustStock({ ...stock, ...create("cards-stock"), variantId: "cards" }));
    yield* saved(staff.saveShipping({ ...shipping, amount: 200 }));
    yield* saved(
      staff.saveTax({
        ...tax,
        revision: taxRevision,
        idempotencyKey: "vat",
        rates: { standard: 2000, zero: 0 },
        taxShipping: true,
      }),
    );
    yield* saved(
      site.saveCart({
        ...cart,
        lines: [map, { variantId: "cards", quantity: 1 }],
        delivery: { methodId: shipping.id, address },
      }),
    );
    // The map is £6 with tax and the cards are £15, so £0.57 of the £2 postage is taxed.
    expect(yield* ready(site.prepare(owner))).toMatchObject({
      lines: [
        { tax: 100, total: 600 },
        { tax: 0, total: 1500 },
      ],
      shipping: 200,
      shippingTax: 11,
      tax: 111,
      amount: 2311,
    });
  }),
);

it.effect("the tax on postage is the same however many lines the parcel holds", () =>
  Effect.gen(function* () {
    const { site, staff } = yield* setup();
    const japan = { market: "jp", currency: "JPY" };
    const ids = [variant.id, "second", "third", "fourth", "fifth", "sixth"];
    for (const id of ids) {
      if (id !== variant.id) {
        yield* saved(staff.saveVariant({ ...variant, ...create(id), id }));
        yield* saved(staff.adjustStock({ ...stock, ...create("stock-" + id), variantId: id }));
      }
      yield* saved(
        staff.savePrice({
          ...price,
          ...japan,
          ...create("yen-" + id),
          variantId: id,
          amount: 1000,
        }),
      );
    }
    yield* saved(staff.saveShipping({ ...shipping, ...japan, amount: 500 }));
    yield* saved(
      staff.saveTax({
        ...tax,
        ...japan,
        ...create("jp-tax"),
        country: "JP",
        rates: { standard: 1000 },
        taxShipping: true,
      }),
    );
    for (const count of [1, 3, 6]) {
      const basket = { buyer: owner.buyer, cartId: `parcel-${count}` };
      yield* saved(
        site.saveCart({
          ...cart,
          ...japan,
          ...basket,
          idempotencyKey: basket.cartId,
          lines: ids.slice(0, count).map((variantId) => ({ variantId, quantity: 1 })),
          delivery: { methodId: shipping.id, address: { ...address, country: "JP" } },
        }),
      );
      expect(yield* ready(site.prepare(basket))).toMatchObject({ shipping: 500, shippingTax: 50 });
    }
  }),
);

it.effect("postage on free goods costs the same in any basket order", () =>
  Effect.gen(function* () {
    const { site, staff, taxRevision } = yield* setup();
    yield* saved(
      staff.saveVariant({ ...variant, ...create("cards"), id: "cards", taxClass: "zero" }),
    );
    yield* saved(
      staff.savePrice({ ...price, ...create("cards-price"), variantId: "cards", amount: 1500 }),
    );
    yield* saved(staff.adjustStock({ ...stock, ...create("cards-stock"), variantId: "cards" }));
    yield* saved(staff.saveShipping({ ...shipping, amount: 200 }));
    yield* saved(
      staff.saveTax({
        ...tax,
        revision: taxRevision,
        idempotencyKey: "vat",
        rates: { standard: 2000, zero: 0 },
        taxShipping: true,
      }),
    );
    yield* saved(
      staff.saveDiscount({
        ...uk,
        ...create("free"),
        code: "FREE",
        label: "Everything free",
        active: true,
        minimumSubtotal: 0,
        benefit: { kind: "percent", basisPoints: 10_000 },
      }),
    );
    const lines = [map, { variantId: "cards", quantity: 1 }];
    for (const [cartId, order] of [
      ["map-first", lines],
      ["cards-first", lines.toReversed()],
    ] as const) {
      const basket = { buyer: owner.buyer, cartId };
      yield* saved(
        site.saveCart({
          ...cart,
          ...basket,
          idempotencyKey: cartId,
          lines: order,
          discountCode: "FREE",
          delivery: { methodId: shipping.id, address },
        }),
      );
      // The £5 map is a quarter of the £20 list price, so it carries £0.50 of the £2 postage.
      expect(yield* ready(site.prepare(basket))).toMatchObject({
        discount: 2000,
        shipping: 200,
        shippingTax: 10,
        amount: 210,
      });
    }
  }),
);

it.effect("a penny that can't be split goes to the same goods in any basket order", () =>
  Effect.gen(function* () {
    const { site, staff, taxRevision } = yield* setup();
    yield* saved(
      staff.saveVariant({ ...variant, ...create("cards"), id: "cards", taxClass: "zero" }),
    );
    yield* saved(staff.savePrice({ ...price, ...create("cards-price"), variantId: "cards" }));
    yield* saved(staff.adjustStock({ ...stock, ...create("cards-stock"), variantId: "cards" }));
    yield* saved(staff.saveShipping({ ...shipping, amount: 209 }));
    yield* saved(
      staff.saveTax({
        ...tax,
        revision: taxRevision,
        idempotencyKey: "vat",
        mode: "inclusive",
        rates: { standard: 2000, zero: 0 },
        taxShipping: true,
      }),
    );
    yield* saved(
      staff.saveDiscount({
        ...uk,
        ...create("almost-free"),
        code: "PENNY",
        label: "All but a penny",
        active: true,
        minimumSubtotal: 0,
        benefit: { kind: "fixed", amount: 999 },
      }),
    );
    const lines = [map, { variantId: "cards", quantity: 1 }];
    const prepare = Effect.fnUntraced(function* (
      cartId: string,
      order: typeof lines,
      code?: string,
    ) {
      const basket = { buyer: owner.buyer, cartId };
      yield* saved(
        site.saveCart({
          ...cart,
          ...basket,
          idempotencyKey: cartId,
          lines: order,
          ...(code && { discountCode: code }),
          delivery: { methodId: shipping.id, address },
        }),
      );
      return yield* ready(site.prepare(basket));
    });
    for (const [name, order] of [
      ["map-first", lines],
      ["cards-first", lines.toReversed()],
    ] as const) {
      // Each half of the £2.09 postage is £1.045. The map's is £1.04, with £0.17 of tax inside.
      expect(yield* prepare(name, order)).toMatchObject({ shippingTax: 17, amount: 1209 });
      // The remaining penny belongs to the map, so all the postage carries its tax.
      expect(yield* prepare(name + "-penny", order, "PENNY")).toMatchObject({
        lines: expect.arrayContaining([
          expect.objectContaining({ variantId: variant.id, total: 1 }),
          expect.objectContaining({ variantId: "cards", total: 0 }),
        ]),
        shippingTax: 35,
        amount: 210,
      });
    }
  }),
);

it.effect("a promotion that doesn't divide evenly still adds up across the lines", () =>
  Effect.gen(function* () {
    const { site, staff } = yield* setup();
    const extra = ["second", "third"];
    for (const id of extra) {
      yield* saved(staff.saveVariant({ ...variant, ...create(id), id }));
      yield* saved(staff.savePrice({ ...price, ...create("price-" + id), variantId: id }));
      yield* saved(staff.adjustStock({ ...stock, ...create("stock-" + id), variantId: id }));
    }
    yield* saved(
      staff.saveDiscount({
        ...uk,
        ...create("pound"),
        code: "POUND",
        label: "One pound off",
        active: true,
        minimumSubtotal: 0,
        benefit: { kind: "fixed", amount: 100 },
      }),
    );
    yield* saved(
      site.saveCart({
        ...cart,
        lines: [map, ...extra.map((variantId) => ({ variantId, quantity: 1 }))],
        discountCode: "POUND",
      }),
    );
    const quote = yield* ready(site.prepare(owner));
    expect(quote.lines.map(({ promotion }) => promotion)).toEqual([34, 33, 33]);
    expect(quote).toMatchObject({ discount: 100, amount: 1400 });
  }),
);

it.effect("a class without a rate in this region blocks the quote", () =>
  Effect.gen(function* () {
    const { site, staff, variantRevision } = yield* setup();
    yield* saved(
      staff.saveVariant({
        ...variant,
        revision: variantRevision,
        idempotencyKey: "reduced",
        taxClass: "reduced",
      }),
    );
    yield* saved(site.saveCart(cart));
    expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "tax" });
  }),
);

it.effect("a tax class has one spelling, so a rate can't miss the variants that need it", () =>
  Effect.gen(function* () {
    const { staff, taxRevision, variantRevision } = yield* setup();
    const rate = { ...tax, revision: taxRevision, idempotencyKey: "reduced-rate" };
    const item = { ...variant, revision: variantRevision, idempotencyKey: "reduced-item" };
    for (const save of [
      staff.saveTax({ ...rate, rates: { standard: 0, Reduced: 500 } }),
      staff.saveVariant({ ...item, taxClass: "Reduced" }),
    ])
      expect(yield* Effect.flip(save)).toMatchObject({ _tag: "InvalidInput" });
    yield* saved(staff.saveTax({ ...rate, rates: { standard: 0, reduced: 500 } }));
    yield* saved(staff.saveVariant({ ...item, taxClass: "reduced" }));
  }),
);
