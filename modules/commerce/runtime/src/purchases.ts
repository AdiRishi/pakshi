import type { D1PreparedStatement } from "@cloudflare/workers-types";
import { Accept, DiscountInput, Quote, type AcceptResult } from "@repo/commerce-contract";
import { movements } from "@repo/inventory";
import { Clock, Effect, Option, Schema } from "effect";

import { buyer, cartClaimed, customers, quoteTerms } from "./carts.js";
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
const purchase = {
  terms: quoteTerms,
  state: Schema.NullOr(Schema.Literals(["held", "paid", "released"])),
  customerId: DiscountInput.fields.customerId,
};
const Review = Schema.Struct({ ...purchase, giftReturned: Schema.Natural });
const decodeReview = Schema.decodeUnknownSync(Schema.NullOr(Review));
const result = Schema.decodeUnknownSync(
  Schema.Struct({
    ...purchase,
    revision: Quote.fields.revision,
    claimed: Schema.BooleanFromBit,
  }),
);

const inStock = `NOT EXISTS (
    SELECT 1 FROM json_each(q.terms,'$.lines') line WHERE json_extract(line.value,'$.fulfilment.kind')='physical'
      AND NOT EXISTS (SELECT 1 FROM commerce_stock s WHERE s.variant_id=json_extract(line.value,'$.variantId')
        AND s.on_hand-s.held>=json_extract(line.value,'$.quantity')))`;
const inCredit = `(json_extract(q.terms,'$.giftCard')=0 OR EXISTS (
    SELECT 1 FROM commerce_gift_cards WHERE id=q.gift_card_id AND active=1
      AND balance-held>=json_extract(q.terms,'$.giftCard')))`;

const reserve = `INSERT INTO commerce_purchases(quote_id,buyer,cart_id,revision,state,transition)
  SELECT q.id,q.buyer,q.cart_id,c.revision,'held',?1
  FROM commerce_quotes q JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
  WHERE q.id=?2 AND q.buyer=?3 AND json_extract(q.terms,'$.recipientId') IS ?4 AND q.customer_id IS ?5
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
        WHERE v.id=json_extract(line.value,'$.variantId') AND v.revision=json_extract(line.value,'$.variantRevision')
          AND p.active=1 AND v.active=1 AND r.active=1
          AND r.market=json_extract(q.terms,'$.market') AND r.currency=json_extract(q.terms,'$.currency')))
    AND ${inStock} AND ${inCredit}
  ON CONFLICT DO NOTHING`;

export function purchaseOperations(db: Database) {
  const review = Effect.fnUntraced(function* (
    input: typeof Claim.Type,
  ): Effect.fn.Return<typeof Review.Type | null> {
    const decoded = claimInput(input);
    if (Option.isNone(decoded)) return null;
    const { buyer, quoteId } = decoded.value;
    const row = yield* Effect.promise(() =>
      db
        .prepare(`SELECT q.terms,q.customer_id AS customerId,p.state,
          (SELECT coalesce(sum(delta),0) FROM commerce_gift_changes
            WHERE quote_id=q.id AND kind='refund') AS giftReturned
          FROM commerce_quotes q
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
        db.prepare(reserve).bind(transition, quoteId, buyer, recipientId, customerId, now),
        ...(reserveCheckout ? [reserveCheckout] : []),
        ...movements(db, transition, "hold", now),
        db
          .prepare(`SELECT q.terms,q.customer_id AS customerId,s.state,c.revision,${cartClaimed} AS claimed
        FROM commerce_quotes q JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
        LEFT JOIN commerce_purchases s ON s.quote_id=q.id WHERE q.id=? AND q.buyer=?`)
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

  /** With `reclaim`, a payment that arrived after the holds were released takes the goods if they remain. */
  const settle = Effect.fnUntraced(function* (
    input: Settlement,
    { reclaim }: { readonly reclaim: boolean } = { reclaim: true },
  ): Effect.fn.Return<Quote | null> {
    const decoded = paymentInput(input);
    if (Option.isNone(decoded)) return null;
    const { buyer, quoteId, checkoutId, amount, currency } = decoded.value;
    const now = yield* Clock.currentTimeMillis;
    const [hold, sale] = [crypto.randomUUID(), crypto.randomUUID()];
    const matches = `p.quote_id=?2 AND p.buyer=?3 AND NOT EXISTS (
        SELECT 1 FROM commerce_purchases WHERE checkout_id=?4)
      AND q.id=p.quote_id AND json_extract(q.terms,'$.amount')=?5 AND json_extract(q.terms,'$.currency')=?6`;
    const values = [quoteId, buyer, checkoutId, amount, currency];
    const batch = yield* Effect.promise(() =>
      db.batch([
        ...(reclaim
          ? [
              db
                .prepare(`UPDATE commerce_purchases AS p SET state='held',transition=?1
        FROM commerce_quotes q WHERE p.state='released' AND ${matches} AND ${inStock} AND ${inCredit}`)
                .bind(hold, ...values),
              ...movements(db, hold, "hold", now),
            ]
          : []),
        db
          .prepare(`UPDATE commerce_purchases AS p SET state='paid',checkout_id=?4,transition=?1
        FROM commerce_quotes q WHERE p.state='held' AND ${matches}`)
          .bind(sale, ...values),
        ...movements(db, sale, "sale", now),
        db
          .prepare(`SELECT q.terms FROM commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id
        WHERE p.quote_id=? AND p.buyer=? AND p.checkout_id=? AND p.state='paid'`)
          .bind(quoteId, buyer, checkoutId),
      ]),
    );
    const saved = quote(batch.at(-1)?.results[0] ?? null)?.terms;
    return saved?.amount === amount && saved.currency === currency ? saved : null;
  });

  /**
   * Place these statements immediately after the write that closes the checkout, in the same batch.
   * SQLite's changes() must report one closed checkout.
   */
  const release = ({ buyer, quoteId }: typeof Claim.Type, now: number) => {
    const transition = crypto.randomUUID();
    return [
      db
        .prepare(`UPDATE commerce_purchases SET state='released',transition=?
        WHERE quote_id=? AND buyer=? AND state='held' AND changes()=1`)
        .bind(transition, quoteId, buyer),
      ...movements(db, transition, "release", now),
      db
        .prepare(`UPDATE commerce_carts SET revision=? WHERE buyer=? AND id=(
        SELECT cart_id FROM commerce_purchases WHERE transition=?)`)
        .bind(crypto.randomUUID(), buyer, transition),
    ];
  };

  return { review, accept, settle, release };
}
