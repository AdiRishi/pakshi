import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect, Fiber } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { makeCommerce } from "../../src/index.ts";
import {
  address,
  audio,
  cart,
  create,
  gift,
  map,
  owner,
  price,
  ready,
  saved,
  setup,
  shipping,
  tax,
  uk,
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

it.effect("moving a guest cart carries the card and address once and closes the old quote", () =>
  Effect.gen(function* () {
    const { staff, site, accept } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    yield* saved(staff.saveShipping(shipping));
    const delivery = { methodId: shipping.id, address };
    const revision = yield* saved(site.saveCart({ ...cart, delivery, giftCardCode: gift.code }));
    const quote = yield* ready(site.prepare(owner));
    const account = { buyer: "user:casey", cartId: cart.cartId };
    const claim = { ...account, guest: cart.buyer, revision };
    const moved = yield* saved(site.claimCart(claim));
    expect(yield* ready(site.prepare(account))).toMatchObject({
      amount: 450,
      giftCard: 300,
      delivery: { address },
    });
    expect(yield* site.cart(owner)).toMatchObject({ lines: [], hasGiftCard: false });
    expect(yield* site.cart(owner)).not.toHaveProperty("delivery");
    expect(yield* accept({ buyer: cart.buyer, quoteId: quote.id })).toEqual({ status: "changed" });
    expect(yield* site.claimCart({ ...claim, buyer: "user:kim" })).toEqual({ status: "conflict" });
    const edit = { ...cart, ...account, lines: [], revision: moved, idempotencyKey: "clear" };
    const updated = yield* saved(site.saveCart(edit));
    expect(yield* saved(site.claimCart(claim))).toBe(moved);
    expect(yield* site.cart(account)).toMatchObject({ revision: updated, lines: [] });
  }),
);

it.effect("a guest who has already started paying keeps the original purchase", () =>
  Effect.gen(function* () {
    const { site, accept } = yield* setup();
    const revision = yield* saved(site.saveCart(cart));
    const quote = yield* ready(site.prepare(owner));
    const purchase = { buyer: owner.buyer, quoteId: quote.id };
    expect((yield* accept(purchase)).status).toBe("accepted");
    const account = { buyer: "user:casey", cartId: cart.cartId };
    expect(yield* site.claimCart({ ...account, guest: cart.buyer, revision })).toEqual({
      status: "conflict",
    });
    expect(yield* site.cart(account)).toBeNull();
    expect(yield* site.cart(owner)).toMatchObject({ acceptedQuoteId: quote.id });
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
          rateBps: 1250,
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
      const { site } = makeCommerce({
        db: env.DB,
        discounts: {
          folded: async ({ quantity, customerId }) =>
            quantity >= 3 && customerId === "club-member"
              ? { label: "Group rate", percentOff: 15 }
              : null,
        },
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
        lines: [{ discount: 225, discountLabel: "Group rate" }, { discount: 0 }],
        promotion: { code: "CLUB", label: "Walkers", amount: 208 },
        discount: 433,
        shipping: 250,
        tax: 265,
        giftCard: 300,
        amount: 2082,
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
    const broken = makeCommerce({
      db: env.DB,
      discounts: {
        folded: () => {
          throw new Error("offline");
        },
      },
    });
    const invalid = makeCommerce({
      db: env.DB,
      discounts: { folded: () => ({ label: "Group rate", percentOff: 101 }) },
    });
    for (const shop of [broken, invalid])
      expect(yield* shop.site.prepare(owner)).toEqual({ status: "blocked", reason: "hook" });
    const retry = makeCommerce({
      db: env.DB,
      discounts: { folded: () => ({ label: "Group rate", percentOff: 15 }) },
    });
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
          rateBps: 2000,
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
      staff.saveTax({ ...tax, revision: taxRevision, idempotencyKey: "taxable", rateBps: 1 }),
    );
    expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "amount" });
  }),
);

it.effect("a personal discount follows the verified buyer when the listener is someone else", () =>
  Effect.gen(function* () {
    const { staff } = yield* setup();
    yield* withAudio(staff);
    const { site } = makeCommerce({
      db: env.DB,
      discounts: {
        audio: ({ customerId }) =>
          customerId === "member" ? { percentOff: 25, label: "Member" } : null,
      },
    });
    yield* saved(site.saveCart({ ...cart, lines: [audio] }));
    const guest = yield* ready(site.prepare({ ...owner, recipientId: "member" }));
    expect(guest.amount).toBe(800);
    const request = {
      ...owner,
      idempotencyKey: "member-quote",
      recipientId: "friend",
      customerId: "member",
    };
    const member = yield* ready(site.prepare(request));
    expect(member).toMatchObject({ recipientId: "friend", amount: 600 });
    const changed = { ...request, customerId: "another-member" };
    expect(yield* site.prepare(changed)).toEqual({ status: "blocked", reason: "changed" });
    const fresh = makeCommerce({ db: env.DB });
    const accept = { buyer: owner.buyer, recipientId: "friend", quoteId: member.id };
    expect(yield* fresh.accept(accept)).toEqual({ status: "changed" });
    const original = { ...accept, customerId: "member" };
    expect(yield* fresh.accept(original)).toEqual({ status: "accepted", quote: member });
  }),
);

function pauseDiscount() {
  const calculating = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const { site } = makeCommerce({
    db: env.DB,
    discounts: {
      folded: async () => {
        calculating.resolve();
        await resume.promise;
        return { label: "Group", percentOff: 10 };
      },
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
