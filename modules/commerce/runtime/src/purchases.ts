import type { D1PreparedStatement } from "@cloudflare/workers-types";
import { Accept, DiscountInput, GiftCard, Quote, type AcceptResult } from "@repo/commerce-contract";
import { movements } from "@repo/inventory";
import { Clock, Effect, Option, Schema } from "effect";

import { buyer, CartDetails, customers, details, quoteTerms } from "./carts.js";
import type { Database } from "./writes.js";

const Claim = Schema.Struct({ buyer, ...Accept.fields });
const Acceptance = Schema.Struct({ ...Claim.fields, ...customers });
const Payment = Schema.Struct({
  ...Claim.fields,
  checkoutId: Quote.fields.id,
  amount: Quote.fields.amount,
  currency: Quote.fields.currency,
});
export type Settlement = typeof Payment.Type;
const claimInput = Schema.decodeUnknownOption(Claim);
const acceptInput = Schema.decodeUnknownOption(Acceptance, { onExcessProperty: "error" });
const paymentInput = Schema.decodeUnknownOption(Payment);

const quote = Schema.decodeUnknownSync(Schema.NullOr(Schema.Struct({ terms: quoteTerms })));
const Review = Schema.Struct({
  terms: quoteTerms,
  state: Schema.NullOr(Schema.Literals(["held", "paid", "released"])),
  customerId: DiscountInput.fields.customerId,
});
const decodeReview = Schema.decodeUnknownSync(Schema.NullOr(Review));
export const AcceptedCart = Schema.Struct({
  buyer,
  customerId: DiscountInput.fields.customerId,
  quote: Quote,
  details: CartDetails,
  giftCardId: Schema.NullOr(GiftCard.fields.id),
  giftHash: Schema.NullOr(Schema.NonEmptyString),
  preparationKey: Schema.NullOr(Schema.NonEmptyString),
  heldUntil: Schema.Natural,
});
export type AcceptedCart = typeof AcceptedCart.Type;
const decodeCart = Schema.decodeUnknownSync(
  Schema.NullOr(Schema.Struct({ ...AcceptedCart.fields, quote: quoteTerms, details })),
);
const result = Schema.decodeUnknownSync(
  Schema.Struct({
    ...Review.fields,
    revision: Quote.fields.revision,
    claimed: Schema.BooleanFromBit,
  }),
);

const holdMillis = 30 * 60_000;
const due = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ ...Claim.fields, heldUntil: Schema.Natural })),
);

const reserve = `INSERT INTO commerce_purchases(quote_id,buyer,cart_id,state,held_until,transition)
  SELECT q.id,q.buyer,q.cart_id,'held',?1,?2
  FROM commerce_quotes q JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
  WHERE q.id=?3 AND q.buyer=?4 AND json_extract(q.terms,'$.recipientId') IS ?5 AND q.customer_id IS ?7
    AND json_extract(q.terms,'$.expiresAt')>?6 AND json_extract(q.terms,'$.revision')=c.revision
    AND EXISTS (SELECT 1 FROM commerce_tax
      WHERE market=json_extract(q.terms,'$.market') AND currency=json_extract(q.terms,'$.currency')
        AND revision=json_extract(q.terms,'$.taxRule.revision'))
    AND (json_extract(q.terms,'$.delivery') IS NULL OR EXISTS (
      SELECT 1 FROM commerce_shipping WHERE market=json_extract(q.terms,'$.market')
        AND currency=json_extract(q.terms,'$.currency') AND id=json_extract(q.terms,'$.delivery.methodId')
        AND revision=json_extract(q.terms,'$.delivery.revision') AND active=1))
    AND NOT EXISTS (
      SELECT 1 FROM json_each(q.terms,'$.lines') line WHERE NOT EXISTS (
        SELECT 1 FROM commerce_variants v
        JOIN commerce_products p ON p.id=v.product_id
        JOIN commerce_prices r ON r.variant_id=v.id
        LEFT JOIN commerce_stock s ON s.variant_id=v.id
        WHERE v.id=json_extract(line.value,'$.variantId') AND v.revision=json_extract(line.value,'$.variantRevision')
          AND p.active=1 AND v.active=1 AND r.active=1
          AND r.market=json_extract(q.terms,'$.market') AND r.currency=json_extract(q.terms,'$.currency')
          AND (json_extract(line.value,'$.fulfilment.kind')='access'
            OR s.on_hand-s.held>=json_extract(line.value,'$.quantity'))))
    AND (json_extract(q.terms,'$.giftCard')=0 OR EXISTS (
      SELECT 1 FROM commerce_gift_cards WHERE id=q.gift_card_id
        AND currency=json_extract(q.terms,'$.currency') AND active=1
        AND (expires_at IS NULL OR expires_at>?6) AND balance-held>=json_extract(q.terms,'$.giftCard')))
  ON CONFLICT DO NOTHING`;

export function purchaseOperations(db: Database) {
  const capture = Effect.fnUntraced(function* ({ buyer, quoteId }: typeof Claim.Type) {
    return decodeCart(
      yield* Effect.promise(() =>
        db
          .prepare(`SELECT q.buyer,q.customer_id AS customerId,q.terms AS quote,c.details,
          q.gift_card_id AS giftCardId,c.gift_hash AS giftHash,q.idempotency_key AS preparationKey,
          p.held_until AS heldUntil
          FROM commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id
          JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
          LEFT JOIN commerce_gift_cards g ON g.id=q.gift_card_id
          WHERE p.quote_id=? AND p.buyer=? AND p.state='held'
            AND p.buyer=q.buyer AND p.cart_id=q.cart_id AND c.gift_hash IS g.code_hash
            AND c.revision=json_extract(q.terms,'$.revision')`)
          .bind(quoteId, buyer)
          .first(),
      ),
    );
  });

  const review = Effect.fnUntraced(function* (
    input: typeof Claim.Type,
  ): Effect.fn.Return<typeof Review.Type | null> {
    const decoded = claimInput(input);
    if (Option.isNone(decoded)) return null;
    const { buyer, quoteId } = decoded.value;
    const row = yield* Effect.promise(() =>
      db
        .prepare(`SELECT q.terms,q.customer_id AS customerId,p.state FROM commerce_quotes q
          LEFT JOIN commerce_purchases p ON p.quote_id=q.id WHERE q.id=? AND q.buyer=?`)
        .bind(quoteId, buyer)
        .first(),
    );
    return decodeReview(row);
  });

  const accept = Effect.fnUntraced(function* (
    input: typeof Acceptance.Type,
    /** Runs immediately after the guarded hold. Require changes() = 1 in this statement. */
    reserveCheckout?: D1PreparedStatement,
  ): Effect.fn.Return<AcceptResult> {
    const decoded = acceptInput(input);
    if (Option.isNone(decoded)) return { status: "invalid" };
    const { buyer, quoteId } = decoded.value;
    const recipientId = decoded.value.recipientId ?? null;
    const customerId = decoded.value.customerId ?? null;
    const now = yield* Clock.currentTimeMillis;
    const transition = crypto.randomUUID();
    const batch = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(reserve)
          .bind(now + holdMillis, transition, quoteId, buyer, recipientId, now, customerId),
        ...(reserveCheckout ? [reserveCheckout] : []),
        ...movements(db, transition, "hold", now),
        db
          .prepare(`SELECT q.terms,q.customer_id AS customerId,p.state,c.revision,EXISTS (
          SELECT 1 FROM commerce_purchases WHERE buyer=q.buyer AND cart_id=q.cart_id AND state!='released'
        ) AS claimed
        FROM commerce_quotes q JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
        LEFT JOIN commerce_purchases p ON p.quote_id=q.id WHERE q.id=? AND q.buyer=?`)
          .bind(quoteId, buyer),
      ]),
    );
    const row = batch.at(-1)?.results[0];
    if (!row) return { status: "missing" };
    const { state, terms, claimed, revision, customerId: previous } = result(row);
    if (state === "held" || state === "paid") return { status: "accepted", quote: terms };
    if (state === "released" || terms.expiresAt <= now) return { status: "expired" };
    if (claimed) return { status: "conflict" };
    if (revision !== terms.revision || recipientId !== terms.recipientId || customerId !== previous)
      return { status: "changed" };
    return { status: "unavailable" };
  });

  const accepted = Effect.fnUntraced(function* (
    input: typeof Claim.Type,
  ): Effect.fn.Return<Quote | null> {
    const decoded = claimInput(input);
    if (Option.isNone(decoded)) return null;
    const { buyer, quoteId } = decoded.value;
    const row = yield* Effect.promise(() =>
      db
        .prepare(`SELECT q.terms FROM commerce_purchases p
      JOIN commerce_quotes q ON q.id=p.quote_id WHERE p.quote_id=? AND p.buyer=? AND p.state!='released'`)
        .bind(quoteId, buyer)
        .first(),
    );
    return quote(row)?.terms ?? null;
  });

  const settle = Effect.fnUntraced(function* (input: Settlement): Effect.fn.Return<Quote | null> {
    const decoded = paymentInput(input);
    if (Option.isNone(decoded)) return null;
    const { buyer, quoteId, checkoutId, amount, currency } = decoded.value;
    const now = yield* Clock.currentTimeMillis;
    const transition = crypto.randomUUID();
    const batch = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`UPDATE commerce_purchases SET state='paid',checkout_id=?1,transition=?2
        WHERE quote_id=?3 AND buyer=?4 AND state='held'
          AND NOT EXISTS (SELECT 1 FROM commerce_purchases WHERE checkout_id=?1)
          AND EXISTS (SELECT 1 FROM commerce_quotes WHERE id=?3
            AND json_extract(terms,'$.amount')=?5 AND json_extract(terms,'$.currency')=?6)`)
          .bind(checkoutId, transition, quoteId, buyer, amount, currency),
        ...movements(db, transition, "sale", now),
        db
          .prepare(`SELECT q.terms FROM commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id
        WHERE p.quote_id=? AND p.buyer=? AND p.checkout_id=? AND p.state='paid'`)
          .bind(quoteId, buyer, checkoutId),
      ]),
    );
    const saved = quote(batch.at(-1)?.results[0] ?? null)?.terms;
    return saved?.amount === amount && saved.currency === currency ? saved : null;
  });

  const dueHolds = Effect.fnUntraced(function* () {
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* Effect.promise(() =>
      db
        .prepare(`SELECT buyer,quote_id AS quoteId,held_until AS heldUntil
      FROM commerce_purchases WHERE state='held' AND held_until<=? ORDER BY held_until,quote_id`)
        .bind(now)
        .all(),
    );
    return due(rows.results);
  });

  const release = Effect.fnUntraced(function* (input: typeof Claim.Type) {
    const decoded = claimInput(input);
    if (Option.isNone(decoded)) return false;
    const { buyer, quoteId } = decoded.value;
    const now = yield* Clock.currentTimeMillis;
    const transition = crypto.randomUUID();
    const batch = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`UPDATE commerce_purchases SET state='released',transition=?
        WHERE quote_id=? AND buyer=? AND state='held'`)
          .bind(transition, quoteId, buyer),
        ...movements(db, transition, "release", now),
        db
          .prepare(`UPDATE commerce_carts SET revision=? WHERE buyer=? AND id=(
        SELECT cart_id FROM commerce_purchases WHERE transition=?)`)
          .bind(crypto.randomUUID(), buyer, transition),
        db
          .prepare(
            "SELECT 1 FROM commerce_purchases WHERE quote_id=? AND buyer=? AND state='released'",
          )
          .bind(quoteId, buyer),
      ]),
    );
    return batch.at(-1)?.results.length === 1;
  });

  return { review, accept, accepted, capture, settle, dueHolds, release };
}
