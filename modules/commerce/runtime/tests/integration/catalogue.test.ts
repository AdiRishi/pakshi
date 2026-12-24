import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  create,
  gift,
  price,
  product,
  saved,
  setup,
  stock,
  uk,
  variant,
  withAudio,
} from "../store.ts";

it.effect("only active offers with an exact market and currency appear in the shop", () =>
  Effect.gen(function* () {
    const { site, staff, productRevision, variantRevision } = yield* setup();
    yield* saved(
      staff.savePrice({ ...price, ...create("regional"), market: "channel", amount: 395 }),
    );
    yield* saved(staff.savePrice({ ...price, ...create("foreign"), currency: "USD", amount: 725 }));
    expect((yield* site.catalogue(uk))?.items).toMatchObject([{ unitPrice: 500, available: 5 }]);
    expect((yield* site.catalogue({ ...uk, market: "channel" }))?.items).toMatchObject([
      { unitPrice: 395 },
    ]);
    expect((yield* site.catalogue({ ...uk, currency: "USD" }))?.items).toMatchObject([
      { unitPrice: 725 },
    ]);
    expect((yield* site.catalogue({ market: "channel", currency: "USD" }))?.items).toEqual([]);
    yield* saved(
      staff.saveVariant({
        ...variant,
        revision: variantRevision,
        idempotencyKey: "hide",
        active: false,
      }),
    );
    expect((yield* site.catalogue(uk))?.items).toEqual([]);
    yield* saved(
      staff.saveProduct({
        ...product,
        revision: productRevision,
        idempotencyKey: "withdraw",
        active: false,
      }),
    );
    const records = yield* staff.overview();
    expect(records.products).toMatchObject([{ active: false }]);
    expect(records.prices).toHaveLength(3);
  }),
);

it.effect("goods that staff withdraw leave the shop, by product or by price", () =>
  Effect.gen(function* () {
    const { site, staff, productRevision, priceRevision } = yield* setup();
    const items = Effect.map(site.catalogue(uk), (shop) => shop?.items.length);
    const hidden = { idempotencyKey: "hide", active: false };
    const revision = yield* saved(
      staff.saveProduct({ ...product, ...hidden, revision: productRevision }),
    );
    expect(yield* items).toBe(0);
    yield* saved(staff.saveProduct({ ...product, revision, idempotencyKey: "show" }));
    expect(yield* items).toBe(1);
    yield* saved(staff.savePrice({ ...price, ...hidden, revision: priceRevision }));
    expect(yield* items).toBe(0);
  }),
);

it.effect("a retried edit returns its receipt and cannot overwrite a later price", () =>
  Effect.gen(function* () {
    const { staff, site, priceRevision } = yield* setup();
    const edit = { ...price, revision: priceRevision, idempotencyKey: "reprice", amount: 750 };
    const revision = yield* saved(staff.savePrice(edit));
    expect(yield* staff.savePrice({ ...edit, idempotencyKey: "stale", amount: 100 })).toEqual({
      status: "conflict",
    });
    expect(yield* staff.savePrice({ ...edit, amount: 100 })).toEqual({ status: "conflict" });
    yield* saved(staff.savePrice({ ...price, revision, idempotencyKey: "reset" }));
    expect(yield* staff.savePrice(edit)).toEqual({ status: "saved", revision });
    expect((yield* site.catalogue(uk))?.items[0]?.unitPrice).toBe(500);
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

it.effect("only goods have a stock count, and one card's credit is not another's", () =>
  Effect.gen(function* () {
    const { staff } = yield* setup();
    yield* withAudio(staff);
    expect(yield* staff.adjustStock({ ...stock, ...create("files"), variantId: "audio" })).toEqual({
      status: "conflict",
    });
    const second = { ...gift, id: "card-2", idempotencyKey: "issue-2", code: "0".repeat(32) };
    yield* saved(staff.issueGiftCard(gift));
    yield* saved(staff.issueGiftCard({ ...second, amount: 50 }));
    expect((yield* staff.overview()).giftCards).toMatchObject([{ balance: 300 }, { balance: 50 }]);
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

it.effect("invalid amounts, currency and orphaned price lists never reach the storefront", () =>
  Effect.gen(function* () {
    const { staff, site } = yield* setup();
    for (const amount of [0, -1, 1.25, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(yield* Effect.flip(staff.savePrice({ ...price, amount }))).toMatchObject({
        _tag: "InvalidInput",
      });
    }
    expect(yield* Effect.flip(staff.savePrice({ ...price, currency: "usd" }))).toMatchObject({
      _tag: "InvalidInput",
    });
    expect(yield* staff.savePrice({ ...price, ...create("bad"), variantId: "missing" })).toEqual({
      status: "conflict",
    });
    expect((yield* site.catalogue(uk))?.items).toMatchObject([{ unitPrice: 500 }]);
  }),
);
