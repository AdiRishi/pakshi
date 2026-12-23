import { DiscountInput, GiftCard, Quote } from "@repo/commerce-contract";
import { movements } from "@repo/inventory";
import { Clock, Effect, Schema } from "effect";

import { buyer, CartDetails, details, encodeDetails, encodeTerms, quoteTerms } from "./carts.js";
import type { Database } from "./writes.js";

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

const status = Schema.decodeUnknownSync(
  Schema.Literals([
    "held",
    "paid",
    "released",
    "available",
    "cart",
    "quote",
    "claim",
    "movements",
    "stock",
    "giftCard",
    "fulfilment",
  ]),
);
export type CartState = ReturnType<typeof status>;

// A sale can outlive its catalogue. Only a missing hold needs a new availability check.
const inspect = `WITH saved(buyer,cart_id,revision,details,gift_hash,quote_id,terms,customer_id,
    gift_card_id,preparation_key,checkout_id,held_until) AS (VALUES (?,?,?,?,?,?,?,?,?,?,?,?)),
  units AS (
    SELECT json_extract(value,'$.variantId') AS id,json_extract(value,'$.quantity') AS quantity,
      json_extract(value,'$.productId') AS product_id,json_extract(value,'$.variantRevision') AS revision
    FROM saved,json_each(terms,'$.lines') WHERE json_extract(value,'$.fulfilment.kind')='physical'
  ),
  expected AS (
    SELECT 'stock' AS source,id,quantity FROM units
    UNION ALL
    SELECT 'gift',gift_card_id,json_extract(terms,'$.giftCard') FROM saved WHERE json_extract(terms,'$.giftCard')>0
  ),
  history AS (
    SELECT 'stock' AS source,m.variant_id AS id,m.revision,m.kind,m.delta,m.held_delta,st.held
    FROM commerce_stock_changes m JOIN commerce_stock st ON st.variant_id=m.variant_id
    WHERE m.quote_id=(SELECT quote_id FROM saved)
    UNION ALL
    SELECT 'gift',m.gift_card_id,m.revision,m.kind,m.delta,m.held_delta,g.held
    FROM commerce_gift_changes m JOIN commerce_gift_cards g ON g.id=m.gift_card_id
    WHERE m.quote_id=(SELECT quote_id FROM saved)
  )
  SELECT CASE
    WHEN p.state='released' THEN 'released'
    WHEN c.id IS NOT NULL AND (c.revision!=s.revision OR c.details!=s.details OR c.gift_hash IS NOT s.gift_hash)
      THEN 'cart'
    WHEN (q.id IS NOT NULL AND (q.buyer!=s.buyer OR q.cart_id!=s.cart_id OR q.terms!=s.terms
      OR q.customer_id IS NOT s.customer_id OR q.gift_card_id IS NOT s.gift_card_id
      OR q.idempotency_key IS NOT s.preparation_key)) OR EXISTS (
        SELECT 1 FROM commerce_quotes WHERE buyer=s.buyer AND idempotency_key=s.preparation_key AND id!=s.quote_id)
      THEN 'quote'
    WHEN p.buyer!=s.buyer OR p.cart_id!=s.cart_id OR p.held_until!=s.held_until OR p.checkout_id!=s.checkout_id
      OR EXISTS (SELECT 1 FROM commerce_purchases WHERE quote_id!=s.quote_id
        AND (checkout_id=s.checkout_id OR (buyer=s.buyer AND cart_id=s.cart_id AND state!='released')))
      THEN 'claim'
    WHEN s.gift_card_id IS NOT NULL AND (g.code_hash IS NOT s.gift_hash OR g.currency!=json_extract(s.terms,'$.currency'))
      THEN 'giftCard'
    WHEN p.state IS NOT 'paid' AND EXISTS (
      SELECT 1 FROM history WHERE revision IS NOT p.transition) THEN 'movements'
    WHEN p.state IN ('held','paid') THEN CASE
      WHEN (SELECT count(*) FROM history WHERE kind=CASE p.state WHEN 'held' THEN 'hold' ELSE 'sale' END)
        !=(SELECT count(*) FROM expected) THEN 'movements'
      WHEN EXISTS (SELECT 1 FROM expected e WHERE NOT EXISTS (
        SELECT 1 FROM history h WHERE h.source=e.source AND h.id=e.id AND h.revision=p.transition
          AND ((p.state='held' AND h.kind='hold' AND h.delta=0 AND h.held_delta=e.quantity AND h.held>=e.quantity)
            OR (p.state='paid' AND h.kind='sale' AND h.delta=-e.quantity AND h.held_delta=-e.quantity))))
        THEN 'movements'
      ELSE p.state END
    WHEN EXISTS (SELECT 1 FROM units u JOIN commerce_variants v ON v.id=u.id WHERE
      v.product_id!=u.product_id OR v.revision!=u.revision OR json_extract(v.fulfilment,'$.kind')!='physical')
      THEN 'fulfilment'
    WHEN EXISTS (SELECT 1 FROM units u WHERE NOT EXISTS (
      SELECT 1 FROM commerce_stock st WHERE st.variant_id=u.id AND st.on_hand-st.held>=u.quantity))
      THEN 'stock'
    WHEN json_extract(s.terms,'$.giftCard')>0 AND (g.id IS NULL OR g.active!=1
      OR g.balance-g.held<json_extract(s.terms,'$.giftCard')) THEN 'giftCard'
    ELSE 'available' END AS status
  FROM saved s LEFT JOIN commerce_carts c ON c.buyer=s.buyer AND c.id=s.cart_id
    LEFT JOIN commerce_quotes q ON q.id=s.quote_id
    LEFT JOIN commerce_purchases p ON p.quote_id=s.quote_id
    LEFT JOIN commerce_gift_cards g ON g.id=s.gift_card_id`;

export function recovery(db: Database) {
  const capture = Effect.fnUntraced(function* ({
    buyer,
    quoteId,
  }: {
    buyer: string;
    quoteId: string;
  }) {
    return decodeCart(
      yield* Effect.promise(() =>
        db
          .prepare(`SELECT q.buyer,q.customer_id AS customerId,q.terms AS quote,c.details,
          q.gift_card_id AS giftCardId,c.gift_hash AS giftHash,q.idempotency_key AS preparationKey,
          p.held_until AS heldUntil
          FROM commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id
          JOIN commerce_carts c ON c.buyer=q.buyer AND c.id=q.cart_id
          LEFT JOIN commerce_gift_cards g ON g.id=q.gift_card_id
          WHERE p.quote_id=? AND p.buyer=? AND p.state!='released'
            AND p.buyer=q.buyer AND p.cart_id=q.cart_id AND c.gift_hash IS g.code_hash
            AND c.revision=json_extract(q.terms,'$.revision')`)
          .bind(quoteId, buyer)
          .first(),
      ),
    );
  });

  const reconcile = Effect.fnUntraced(function* (
    cart: AcceptedCart & { readonly checkoutId: string },
    mode: "inspect" | "restore",
  ) {
    const {
      buyer,
      customerId,
      giftCardId,
      giftHash,
      preparationKey,
      heldUntil,
      quote,
      checkoutId,
    } = cart;
    const { id, cartId, revision } = quote;
    const terms = encodeTerms(quote);
    const details = encodeDetails(cart.details);
    const values = [
      buyer,
      cartId,
      revision,
      details,
      giftHash,
      id,
      terms,
      customerId,
      giftCardId,
      preparationKey,
      checkoutId,
      heldUntil,
    ];
    const read = db.prepare(inspect).bind(...values);
    const result = status(yield* Effect.promise(() => read.first("status")));
    if (result !== "available" || mode === "inspect") return result;
    const transition = crypto.randomUUID();
    const now = yield* Clock.currentTimeMillis;
    // Claim the purchase first. Its transition guards all inserts, including the two parent rows.
    const batch = yield* Effect.promise(() =>
      db.batch<{ status: string }>([
        db.prepare("PRAGMA defer_foreign_keys=ON"),
        db
          .prepare(`INSERT INTO commerce_purchases(quote_id,buyer,cart_id,state,held_until,transition)
        SELECT ?,?,?,'held',?,? WHERE (${inspect})='available'`)
          .bind(id, buyer, cartId, heldUntil, transition, ...values),
        db
          .prepare(`INSERT INTO commerce_carts(buyer,id,revision,details,gift_hash)
        SELECT buyer,cart_id,?,?,? FROM commerce_purchases WHERE transition=?
        ON CONFLICT(buyer,id) DO NOTHING`)
          .bind(revision, details, giftHash, transition),
        db
          .prepare(`INSERT INTO commerce_quotes(id,buyer,cart_id,idempotency_key,customer_id,terms,gift_card_id)
        SELECT quote_id,buyer,cart_id,?,?,?,? FROM commerce_purchases WHERE transition=?
        ON CONFLICT(id) DO NOTHING`)
          .bind(preparationKey, customerId, terms, giftCardId, transition),
        ...movements(db, transition, "hold", now),
        read,
      ]),
    );
    return status(batch.at(-1)?.results[0]?.status);
  });

  return { capture, reconcile };
}
