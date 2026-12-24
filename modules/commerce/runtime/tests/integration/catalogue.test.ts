import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  accepted,
  cart,
  contact,
  create,
  gift,
  owner,
  price,
  product,
  ready,
  saved,
  setup,
  stock,
  uk,
  variant,
} from "../store.ts";

it.effect("the shop shows active goods with a price for its market and currency", () =>
  Effect.gen(function* () {
    const { site, staff, productRevision, priceRevision } = yield* setup();
    yield* saved(
      staff.savePrice({ ...price, ...create("regional"), market: "channel", amount: 395 }),
    );
    const channel = { ...uk, market: "channel" };
    expect((yield* site.catalogue(uk))?.products).toMatchObject([
      { id: "map", variants: [{ id: "folded", unitPrice: 500, available: 5 }] },
    ]);
    expect((yield* site.catalogue(channel))?.products).toMatchObject([
      { variants: [{ unitPrice: 395 }] },
    ]);
    expect((yield* site.catalogue({ ...uk, currency: "USD" }))?.products ?? []).toEqual([]);
    const hidden = { idempotencyKey: "hide", active: false };
    yield* saved(staff.savePrice({ ...price, ...hidden, revision: priceRevision }));
    expect((yield* site.catalogue(uk))?.products).toEqual([]);
    yield* saved(staff.saveProduct({ ...product, ...hidden, revision: productRevision }));
    expect((yield* site.catalogue(channel))?.products).toEqual([]);
  }),
);

it.effect("the shop shows products, variants and categories in the order staff give them", () =>
  Effect.gen(function* () {
    const { site, staff } = yield* setup();
    const category = yield* saved(
      staff.saveCategory({ ...create("c1"), id: "maps", title: "Maps" }),
    );
    yield* saved(staff.saveCategory({ ...create("c2"), id: "gifts", title: "Gifts" }));
    yield* saved(staff.saveCategory({ ...create("c3"), id: "empty", title: "Christmas" }));
    const mug = { ...product, ...create("mug"), id: "a-mug", title: "Mug" };
    yield* saved(staff.saveProduct({ ...mug, categories: ["maps", "gifts"] }));
    for (const id of ["large", "small"]) {
      yield* saved(staff.saveVariant({ ...variant, ...create(id), id, productId: mug.id }));
      yield* saved(staff.savePrice({ ...price, ...create(id), variantId: id }));
    }
    const shown = Effect.map(site.catalogue(uk), (shop) => ({
      categories: shop?.categories.map(({ id }) => id),
      products: shop?.products.map(({ id, variants, categories }) => [
        id,
        categories,
        variants.map((sold) => sold.id),
      ]),
    }));
    expect(yield* shown).toEqual({
      categories: ["maps", "gifts"],
      products: [
        ["map", [], ["folded"]],
        ["a-mug", ["maps", "gifts"], ["large", "small"]],
      ],
    });

    yield* staff.arrange({ kind: "products", ids: ["a-mug", "map"] });
    yield* staff.arrange({ kind: "variants", ids: ["small", "large"] });
    yield* staff.arrange({ kind: "categories", ids: ["gifts", "maps", "empty"] });
    yield* saved(staff.deleteCategory({ id: "maps", revision: category, idempotencyKey: "gone" }));
    expect(yield* shown).toEqual({
      categories: ["gifts"],
      products: [
        ["a-mug", ["gifts"], ["small", "large"]],
        ["map", [], ["folded"]],
      ],
    });
  }),
);

it.effect("a stock code belongs to one variant and stays on what was sold with it", () =>
  Effect.gen(function* () {
    const shop = yield* setup();
    const { site, staff } = shop;
    const [folded] = (yield* staff.overview()).variants;
    const coded = { ...variant, revision: folded?.revision ?? null, sku: "MAP-1" };
    const revision = yield* saved(staff.saveVariant({ ...coded, idempotencyKey: "code" }));
    const flat = { ...variant, ...create("flat"), id: "flat", title: "Flat", sku: "map-1" };
    expect(yield* staff.saveVariant(flat)).toEqual({ status: "duplicate" });
    yield* saved(staff.saveVariant({ ...flat, idempotencyKey: "flat-2", sku: "ÉTÉ-1" }));
    const summer = { ...variant, ...create("summer"), id: "summer", sku: "e\u0301te\u0301-1" };
    expect(yield* staff.saveVariant(summer)).toEqual({ status: "duplicate" });

    yield* saved(site.saveCart({ ...cart, contact }));
    const quote = yield* ready(site.prepare(owner));
    expect(quote.lines).toMatchObject([{ variantId: "folded", sku: "MAP-1" }]);
    expect((yield* shop.accept({ ...owner, quoteId: quote.id })).status).toBe("accepted");
    yield* saved(staff.saveVariant({ ...coded, revision, idempotencyKey: "recode", sku: "MAP-9" }));
    const sold = yield* accepted(shop, { ...owner, quoteId: quote.id });
    expect(sold?.lines).toMatchObject([{ sku: "MAP-1" }]);
  }),
);

it.effect("stock adjustments apply once and concurrent counts require the current revision", () =>
  Effect.gen(function* () {
    const { staff, stockRevision } = yield* setup();
    const edit = {
      ...stock,
      revision: stockRevision,
      idempotencyKey: "damaged",
      delta: -2,
      reason: "Damaged",
    };
    const [first, second] = yield* Effect.all([staff.adjustStock(edit), staff.adjustStock(edit)], {
      concurrency: 2,
    });
    expect(first.status).toBe("saved");
    expect(second).toEqual(first);
    expect(yield* staff.adjustStock({ ...edit, idempotencyKey: "count" })).toEqual({
      status: "conflict",
    });
    expect((yield* staff.overview()).stock).toMatchObject([{ onHand: 3, held: 0, available: 3 }]);
    expect(yield* staff.stockChanges({ variantId: "folded" })).toMatchObject([
      { kind: "adjustment", delta: -2, reason: "Damaged" },
      { kind: "adjustment", delta: 5, reason: "Supplier delivery" },
    ]);
  }),
);

it.effect(
  "gift card credit cannot be duplicated, overdrawn or read back as a redemption code",
  () =>
    Effect.gen(function* () {
      const { staff } = yield* setup();
      const revision = yield* saved(staff.issueGiftCard(gift));
      expect(yield* staff.issueGiftCard(gift)).toEqual({ status: "saved", revision });
      expect(
        yield* staff.issueGiftCard({ ...gift, id: "other", idempotencyKey: "issue-2" }),
      ).toEqual({ status: "conflict" });
      const past = { ...gift, id: "past", idempotencyKey: "past", code: "f".repeat(32) };
      expect(yield* staff.issueGiftCard({ ...past, expiresAt: 0 })).toEqual({ status: "conflict" });
      const correction = {
        giftCardId: gift.id,
        revision,
        idempotencyKey: "correct",
        active: false,
        delta: -301,
        reason: "Wrong amount",
      };
      expect(yield* staff.adjustGiftCard(correction)).toEqual({ status: "conflict" });
      yield* saved(staff.adjustGiftCard({ ...correction, delta: -100 }));
      const stale = { ...correction, idempotencyKey: "again", delta: -50 };
      expect(yield* staff.adjustGiftCard(stale)).toEqual({ status: "conflict" });
      const { giftCards } = yield* staff.overview();
      expect(giftCards).toMatchObject([{ active: false, balance: 200, available: 200 }]);
      expect(giftCards[0]).not.toHaveProperty("code");
      expect(yield* staff.giftChanges({ giftCardId: gift.id })).toMatchObject([
        { kind: "adjustment", delta: -100 },
        { kind: "issue", delta: 300 },
      ]);
    }),
);

it.effect("the shop's files hold each variant with its stock and prices, and no gift code", () =>
  Effect.gen(function* () {
    const { staff, download } = yield* setup();
    yield* saved(staff.issueGiftCard(gift));
    expect((yield* download("products.export")).split("\r\n").slice(1, 2)).toEqual([
      '"Harbour map","Folded",,"",true,5,0,5,"standard",5,"folded"',
    ]);
    const cards = yield* download("giftCards.export");
    expect(cards).toContain('3,0,3,"GBP",true,,"card-1"');
    expect(cards).not.toContain(gift.code);
  }),
);
