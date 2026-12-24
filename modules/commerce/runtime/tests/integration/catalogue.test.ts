import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { create, gift, price, product, saved, setup, stock, uk } from "../store.ts";

it.effect("the shop shows active goods with a price for its market and currency", () =>
  Effect.gen(function* () {
    const { site, staff, productRevision, priceRevision } = yield* setup();
    yield* saved(
      staff.savePrice({ ...price, ...create("regional"), market: "channel", amount: 395 }),
    );
    const channel = { ...uk, market: "channel" };
    expect((yield* site.catalogue(uk))?.items).toMatchObject([{ unitPrice: 500, available: 5 }]);
    expect((yield* site.catalogue(channel))?.items).toMatchObject([{ unitPrice: 395 }]);
    expect((yield* site.catalogue({ ...uk, currency: "USD" }))?.items ?? []).toEqual([]);
    const hidden = { idempotencyKey: "hide", active: false };
    yield* saved(staff.savePrice({ ...price, ...hidden, revision: priceRevision }));
    expect((yield* site.catalogue(uk))?.items).toEqual([]);
    yield* saved(staff.saveProduct({ ...product, ...hidden, revision: productRevision }));
    expect((yield* site.catalogue(channel))?.items).toEqual([]);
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
