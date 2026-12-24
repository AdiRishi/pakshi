import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import {
  address,
  audio,
  cart,
  commerce,
  contact,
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

it.effect("a cart says what is missing until the buyer can get a quote for it", () =>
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
    const delivery = { ...mixed.delivery, address };
    yield* saved(site.saveCart({ ...mixed, revision, idempotencyKey: "address", delivery }));
    const listener = { ...owner, recipientId: "customer-42" };
    expect(yield* ready(site.prepare(listener))).toMatchObject({
      amount: 1550,
      recipientId: "customer-42",
      delivery: { kind: "shipping", address },
      lines: [
        { fulfilment: { kind: "physical" }, unitPrice: 500 },
        { fulfilment: { kind: "access", resource: "harbour-loop" }, unitPrice: 800 },
      ],
    });
  }),
);

it.effect("goods need someone to write to, which can be the visitor's account", () =>
  Effect.gen(function* () {
    const { site } = yield* setup();
    const guest = { ...owner, buyer: "guest:walker" };
    const revision = yield* saved(site.saveCart({ ...cart, ...guest }));
    expect(yield* site.prepare(guest)).toEqual({
      status: "incomplete",
      requirements: ["contact"],
    });
    const named = { ...cart, ...guest, revision, idempotencyKey: "contact", contact };
    yield* saved(site.saveCart(named));
    expect(yield* ready(site.prepare(guest))).toMatchObject({ contact });
    yield* saved(site.saveCart(cart));
    expect(yield* ready(site.prepare(owner))).toMatchObject({
      contact: { name: "alex", email: "alex@walks.example" },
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
    // The same ID and key, as a new cart, belong to the other guest.
    yield* saved(site.saveCart({ ...cart, ...other, lines: [] }));
    expect(yield* site.cart(owner)).toMatchObject({ revision, lines: [map] });
  }),
);

it.effect("signing in moves the guest's cart once, and never over another cart", () =>
  Effect.gen(function* () {
    const { staff, site, accept } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    yield* saved(staff.saveShipping(shipping));
    const guest = { ...owner, buyer: "guest:session-1" };
    const delivery = { methodId: shipping.id, address };
    const revision = yield* saved(
      site.saveCart({ ...cart, ...guest, delivery, contact, giftCardCode: gift.code }),
    );
    const quote = yield* ready(site.prepare(guest));
    const claim = { ...owner, guest: guest.buyer, revision };
    const kim = { ...owner, buyer: "user:kim" };
    yield* saved(site.saveCart({ ...cart, ...kim, lines: [{ ...map, quantity: 2 }] }));
    expect(yield* site.claimCart({ ...claim, ...kim })).toEqual({ status: "conflict" });

    const moved = yield* saved(site.claimCart(claim));
    expect(yield* ready(site.prepare(owner))).toMatchObject({
      amount: 450,
      giftCard: 300,
      delivery: { address },
      contact,
    });
    const left = yield* site.cart(guest);
    expect(left).toMatchObject({ lines: [], hasGiftCard: false });
    expect(left).not.toHaveProperty("contact");
    expect(yield* accept({ buyer: guest.buyer, quoteId: quote.id })).toEqual({ status: "changed" });
    const edit = { ...cart, lines: [], revision: moved, idempotencyKey: "clear" };
    const updated = yield* saved(site.saveCart(edit));
    yield* saved(site.claimCart(claim));
    expect(yield* site.cart(owner)).toMatchObject({ revision: updated, lines: [] });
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
      yield* saved(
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

it.effect("a promotion or gift card that no longer counts blocks the quote", () =>
  Effect.gen(function* () {
    const { site, staff } = yield* setup();
    const sale = {
      ...uk,
      ...create("sale"),
      code: "SALE",
      active: true,
      label: "Sale",
      minimumSubtotal: 500,
      benefit: { kind: "fixed", amount: 75 },
    } as const;
    yield* saved(staff.saveDiscount({ ...sale, endsAt: 60_000 }));
    yield* saved(staff.saveDiscount({ ...sale, ...create("off"), code: "OFF", active: false }));
    yield* saved(staff.issueGiftCard({ ...gift, expiresAt: 60_000 }));
    let revision = yield* saved(
      site.saveCart({ ...cart, giftCardCode: gift.code, discountCode: "SALE" }),
    );
    expect((yield* ready(site.prepare(owner))).amount).toBe(125);
    yield* TestClock.adjust("1 minute");
    for (const [idempotencyKey, codes, reason] of [
      ["expired", { giftCardCode: null, discountCode: "SALE" }, "discount"],
      ["off", { giftCardCode: null, discountCode: "OFF" }, "discount"],
      ["card", { giftCardCode: gift.code }, "giftCard"],
    ] as const) {
      revision = yield* saved(site.saveCart({ ...cart, ...codes, revision, idempotencyKey }));
      expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason });
    }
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

it.effect("discounts, taxes and postage add up to the penny across classes of goods", () =>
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
      staff.saveDiscount({
        ...uk,
        ...create("half-pound"),
        code: "HALF",
        label: "50p off",
        active: true,
        minimumSubtotal: 0,
        benefit: { kind: "fixed", amount: 50 },
      }),
    );
    yield* saved(
      site.saveCart({
        ...cart,
        discountCode: "HALF",
        lines: [map, { variantId: "cards", quantity: 1 }],
        delivery: { methodId: shipping.id, address },
      }),
    );
    // The region has no rate for the cards yet.
    expect(yield* site.prepare(owner)).toEqual({ status: "blocked", reason: "tax" });
    yield* saved(
      staff.saveTax({
        ...tax,
        revision: taxRevision,
        idempotencyKey: "vat",
        rates: { standard: 2000, zero: 0 },
        taxShipping: true,
      }),
    );
    // Exact shares of the 50p are 12.5p and 37.5p. £0.57 of the £2 postage belongs to the map.
    expect(yield* ready(site.prepare(owner))).toMatchObject({
      subtotal: 2000,
      discount: 50,
      lines: [
        { promotion: 12, tax: 98, total: 586 },
        { promotion: 38, tax: 0, total: 1462 },
      ],
      shipping: 200,
      shippingTax: 11,
      tax: 109,
      amount: 2259,
    });
  }),
);
