import type { Database, Statement } from "@pakshi/runtime";
import { Accept, DiscountInput, Quote, type AcceptResult } from "@repo/commerce-contract";
import { sql, type SQL } from "drizzle-orm";
import { Clock, Effect, Option, Schema } from "effect";

import { movements } from "./balances.js";
import { buyer, cartClaimed, customers, quoteTerms } from "./carts.js";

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

const inStock = sql`NOT EXISTS (
    SELECT 1 FROM json_each(q.terms,'$.lines') line WHERE json_extract(line.value,'$.fulfilment.kind')='physical'
      AND NOT EXISTS (SELECT 1 FROM commerce_stock s WHERE s.variant_id=json_extract(line.value,'$.variantId')
        AND s.on_hand-s.held>=json_extract(line.value,'$.quantity')))`;
const inCredit = sql`(json_extract(q.terms,'$.giftCard')=0 OR EXISTS (
    SELECT 1 FROM commerce_gift_cards WHERE id=q.gift_card_id AND active=1
      AND balance-held>=json_extract(q.terms,'$.giftCard')))`;

const decodeRows = Schema.decodeUnknownSync(Schema.Array(Schema.Unknown));
/** The rows of a batch's last statement, which reads what the batch left. */
const rowsOf = (replies: readonly unknown[]) => decodeRows(replies.at(-1));

interface Hold {
  readonly buyer: string;
  readonly quoteId: string;
  readonly recipientId: string | null;
  readonly customerId: string | null;
}

const reserve = (
  transition: string,
  { buyer, quoteId, recipientId, customerId }: Hold,
  now: number,
) => sql`INSERT INTO commerce_purchases(quote_id,buyer,cart_id,revision,state,transition)
  SELECT q.id,q.buyer,q.cart_id,c.revision,'held',${transition}
  FROM commerce_quotes q JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
  WHERE q.id=${quoteId} AND q.buyer=${buyer} AND json_extract(q.terms,'$.recipientId') IS ${recipientId} AND q.customer_id IS ${customerId}
    AND json_extract(q.terms,'$.expiresAt')>${now} AND json_extract(q.terms,'$.revision')=c.revision
    AND EXISTS (SELECT 1 FROM commerce_tax
      WHERE market=json_extract(q.terms,'$.market') AND currency=json_extract(q.terms,'$.currency')
        AND revision=json_extract(q.terms,'$.taxRevision'))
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

export function purchaseOperations(database: Database["Service"]) {
  const { db, run, batch } = database;
  const review = Effect.fnUntraced(function* (
    input: typeof Claim.Type,
  ): Effect.fn.Return<typeof Review.Type | null, Error> {
    const decoded = claimInput(input);
    if (Option.isNone(decoded)) return null;
    const { buyer, quoteId } = decoded.value;
    const [row] = yield* run(
      db.all(sql`SELECT q.terms,q.customer_id AS customerId,p.state,
          (SELECT coalesce(sum(delta),0) FROM commerce_gift_changes
            WHERE quote_id=q.id AND kind='refund') AS giftReturned
          FROM commerce_quotes q
          LEFT JOIN commerce_purchases p ON p.quote_id=q.id
          WHERE q.id=${quoteId} AND q.buyer=${buyer}`),
    );
    return decodeReview(row ?? null);
  });

  const accept = Effect.fnUntraced(function* (
    input: typeof Acceptance.Type,
    /** For the same batch. The condition says that this call made the hold. */
    open: (held: SQL) => readonly Statement[] = () => [],
  ): Effect.fn.Return<AcceptResult, Error> {
    const decoded = acceptInput(input);
    if (Option.isNone(decoded)) return { status: "invalid" };
    const { buyer, quoteId } = decoded.value;
    const recipientId = decoded.value.recipientId ?? null;
    const customerId = decoded.value.customerId ?? null;
    const now = yield* Clock.currentTimeMillis;
    const transition = crypto.randomUUID();
    const held = sql`EXISTS (SELECT 1 FROM commerce_purchases WHERE transition=${transition})`;
    const hold = { buyer, quoteId, recipientId, customerId };
    const replies = yield* batch([
      db.run(reserve(transition, hold, now)),
      ...movements(database, transition, "hold", now),
      ...open(held),
      db.all(sql`SELECT q.terms,q.customer_id AS customerId,s.state,c.revision,
          ${sql.raw(cartClaimed)} AS claimed
        FROM commerce_quotes q JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
        LEFT JOIN commerce_purchases s ON s.quote_id=q.id
        WHERE q.id=${quoteId} AND q.buyer=${buyer}`),
    ]);
    const [row] = rowsOf(replies);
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
  ): Effect.fn.Return<Quote | null, Error> {
    const decoded = paymentInput(input);
    if (Option.isNone(decoded)) return null;
    const { buyer, quoteId, checkoutId, amount, currency } = decoded.value;
    const now = yield* Clock.currentTimeMillis;
    const [hold, sale] = [crypto.randomUUID(), crypto.randomUUID()];
    const matches = sql`p.quote_id=${quoteId} AND p.buyer=${buyer} AND NOT EXISTS (
        SELECT 1 FROM commerce_purchases WHERE checkout_id=${checkoutId})
      AND q.id=p.quote_id AND json_extract(q.terms,'$.amount')=${amount}
      AND json_extract(q.terms,'$.currency')=${currency}`;
    const replies = yield* batch([
      db.run(sql`UPDATE commerce_purchases AS p SET state='held',transition=${hold}
        FROM commerce_quotes q WHERE ${reclaim ? 1 : 0} AND p.state='released' AND ${matches}
          AND ${inStock} AND ${inCredit}`),
      ...movements(database, hold, "hold", now),
      db.run(sql`UPDATE commerce_purchases AS p SET state='paid',checkout_id=${checkoutId},
          transition=${sale}
        FROM commerce_quotes q WHERE p.state='held' AND ${matches}`),
      ...movements(database, sale, "sale", now),
      db.all(sql`SELECT q.terms FROM commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id
        WHERE p.quote_id=${quoteId} AND p.buyer=${buyer} AND p.checkout_id=${checkoutId}
          AND p.state='paid'`),
    ]);
    const [row] = rowsOf(replies);
    const saved = quote(row ?? null)?.terms;
    return saved?.amount === amount && saved.currency === currency ? saved : null;
  });

  /** For the batch that closes the checkout. `closed` is false if the buyer paid first. */
  const release = Effect.fnUntraced(function* (
    { buyer, quoteId }: typeof Claim.Type,
    closed: SQL,
  ): Effect.fn.Return<readonly Statement[]> {
    const transition = crypto.randomUUID();
    return [
      db.run(sql`UPDATE commerce_purchases SET state='released',transition=${transition}
        WHERE quote_id=${quoteId} AND buyer=${buyer} AND state='held' AND (${closed})`),
      ...movements(database, transition, "release", yield* Clock.currentTimeMillis),
      db.run(sql`UPDATE commerce_carts SET revision=${crypto.randomUUID()} WHERE buyer=${buyer} AND id=(
        SELECT cart_id FROM commerce_purchases WHERE transition=${transition})`),
    ];
  });

  return { review, accept, settle, release };
}
