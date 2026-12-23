import { calculate, distinct, type DiscountHook } from "@repo/carts";
import {
  Cart,
  CartQuery,
  ClaimCart,
  DiscountInput,
  Prepare,
  Quote,
  SaveCart,
  type PrepareResult,
} from "@repo/commerce-contract";
import { findCard } from "@repo/inventory";
import { terms } from "@repo/product-catalogue";
import { Clock, Effect, Option, Schema } from "effect";

import { command, digest, guard, write, type Database } from "./writes.js";

export const tables = [
  `CREATE TABLE IF NOT EXISTS commerce_carts (
    buyer TEXT NOT NULL, id TEXT NOT NULL, revision TEXT NOT NULL,
    details TEXT NOT NULL, gift_hash TEXT,
    PRIMARY KEY(buyer,id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_quotes (
    id TEXT PRIMARY KEY, buyer TEXT NOT NULL, cart_id TEXT NOT NULL, idempotency_key TEXT,
    customer_id TEXT, terms TEXT NOT NULL, gift_card_id TEXT REFERENCES commerce_gift_cards(id),
    FOREIGN KEY(buyer,cart_id) REFERENCES commerce_carts(buyer,id),
    UNIQUE(buyer,idempotency_key)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_purchases (
    quote_id TEXT PRIMARY KEY REFERENCES commerce_quotes(id),
    buyer TEXT NOT NULL, cart_id TEXT NOT NULL, checkout_id TEXT UNIQUE,
    state TEXT NOT NULL CHECK(state IN ('held','paid','released')),
    held_until INTEGER NOT NULL, transition TEXT UNIQUE NOT NULL,
    FOREIGN KEY(buyer,cart_id) REFERENCES commerce_carts(buyer,id),
    CHECK ((state='paid')=(checkout_id IS NOT NULL))
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS commerce_cart_claim
    ON commerce_purchases(buyer,cart_id) WHERE state!='released'`,
  `CREATE INDEX IF NOT EXISTS commerce_due_holds ON commerce_purchases(held_until,quote_id) WHERE state='held'`,
];

export const buyer = Schema.NonEmptyString.check(Schema.isTrimmed());
export const customers = {
  recipientId: Schema.optionalKey(Quote.fields.recipientId),
  customerId: Schema.optionalKey(DiscountInput.fields.customerId),
};
const Get = Schema.Struct({ buyer, ...CartQuery.fields });
const Claim = Schema.Struct({ buyer, guest: buyer, ...ClaimCart.fields });
const Save = Schema.Struct({ buyer, ...SaveCart.fields });
const PrepareCart = Schema.Struct({ buyer, ...customers, ...Prepare.fields });
const strict = { onExcessProperty: "error" } as const;
const getInput = Schema.decodeUnknownOption(Get, strict);
const prepareInput = Schema.decodeUnknownOption(PrepareCart, strict);

export const CartDetails = Schema.Struct({
  market: Cart.fields.market,
  currency: Cart.fields.currency,
  lines: Cart.fields.lines,
  delivery: Cart.fields.delivery,
  discountCode: Cart.fields.discountCode,
});
export const details = Schema.fromJsonString(CartDetails);
export const encodeDetails = Schema.encodeSync(details);
const decodeCart = Schema.decodeUnknownSync(
  Schema.NullOr(
    Schema.Struct({
      cartId: Cart.fields.cartId,
      revision: Cart.fields.revision,
      details,
      giftHash: Schema.NullOr(Schema.String),
      acceptedQuoteId: Cart.fields.acceptedQuoteId,
    }),
  ),
);
export const quoteTerms = Schema.fromJsonString(Quote);
export const encodeTerms = Schema.encodeSync(quoteTerms);
const decodeQuote = Schema.decodeUnknownSync(
  Schema.NullOr(Schema.Struct({ terms: quoteTerms, customerId: DiscountInput.fields.customerId })),
);

async function read(db: Database, { buyer, cartId }: typeof Get.Type) {
  const row = decodeCart(
    await db
      .prepare(`SELECT c.id AS cartId,c.revision,c.details,c.gift_hash AS giftHash,
    p.quote_id AS acceptedQuoteId FROM commerce_carts c LEFT JOIN commerce_purchases p
    ON p.buyer=c.buyer AND p.cart_id=c.id AND p.state!='released'
    WHERE c.buyer=? AND c.id=?`)
      .bind(buyer, cartId)
      .first(),
  );
  if (!row) return null;
  const { details, giftHash, ...fields } = row;
  return { cart: { ...fields, ...details, hasGiftCard: giftHash !== null }, giftHash };
}

export function cartOperations(db: Database, hooks: ReadonlyMap<string, DiscountHook>) {
  const cart = Effect.fnUntraced(function* (input: typeof Get.Type): Effect.fn.Return<Cart | null> {
    const data = getInput(input);
    if (Option.isNone(data)) return null;
    const found = yield* Effect.promise(() => read(db, data.value));
    return found?.cart ?? null;
  });

  const saveCart = command(Save, async (data) => {
    const { buyer, cartId, giftCardCode, lines } = data;
    if (!distinct(lines)) return { status: "invalid" };
    const hash = giftCardCode ? await digest(giftCardCode) : null;
    return write(db, {
      operation: "saveCart",
      owner: buyer,
      input: data,
      condition: `(SELECT revision FROM commerce_carts WHERE buyer=? AND id=?) IS ?
        AND NOT EXISTS (SELECT 1 FROM commerce_purchases WHERE buyer=? AND cart_id=? AND state!='released')`,
      params: [buyer, cartId, data.revision, buyer, cartId],
      statements: (revision) => [
        db
          .prepare(`INSERT INTO commerce_carts(buyer,id,revision,details,gift_hash)
          SELECT ?,?,?,?,? WHERE ${guard}
          ON CONFLICT(buyer,id) DO UPDATE SET revision=excluded.revision,details=excluded.details,
          gift_hash=CASE WHEN ? THEN gift_hash ELSE excluded.gift_hash END`)
          .bind(
            buyer,
            cartId,
            revision,
            encodeDetails(data),
            hash,
            revision,
            Number(giftCardCode === undefined),
          ),
      ],
    });
  });

  const claimCart = command(Claim, (data) => {
    const { buyer, guest, cartId, revision } = data;
    return write(db, {
      operation: "claimCart",
      owner: buyer,
      input: { ...data, idempotencyKey: revision },
      condition: `EXISTS (SELECT 1 FROM commerce_carts WHERE buyer=? AND id=? AND revision=?
          AND json_array_length(details,'$.lines')>0)
        AND NOT EXISTS (SELECT 1 FROM commerce_carts WHERE buyer=? AND id=?)
        AND NOT EXISTS (SELECT 1 FROM commerce_purchases WHERE buyer=? AND cart_id=? AND state!='released')`,
      params: [guest, cartId, revision, buyer, cartId, guest, cartId],
      statements: (next) => [
        db
          .prepare(`INSERT INTO commerce_carts(buyer,id,revision,details,gift_hash)
          SELECT ?,id,?,details,gift_hash FROM commerce_carts WHERE buyer=? AND id=? AND ${guard}`)
          .bind(buyer, next, guest, cartId, next),
        // Earlier quotes still refer to this row. Clear the guest's details and invalidate those quotes.
        db
          .prepare(`UPDATE commerce_carts SET revision=?,gift_hash=NULL,
          details=json_set(json_remove(details,'$.delivery','$.discountCode'),'$.lines',json_array())
          WHERE buyer=? AND id=? AND ${guard}`)
          .bind(crypto.randomUUID(), guest, cartId, next),
      ],
    });
  });

  const prepare = Effect.fnUntraced(function* (
    input: typeof PrepareCart.Type,
  ): Effect.fn.Return<PrepareResult> {
    const data = prepareInput(input);
    if (Option.isNone(data)) return { status: "blocked", reason: "invalid" };
    const { buyer, cartId, idempotencyKey } = data.value;
    const recipientId = data.value.recipientId ?? null;
    const customerId = data.value.customerId ?? null;
    const found = yield* Effect.promise(() => read(db, data.value));
    if (!found) return { status: "blocked", reason: "missing" };
    const { cart, giftHash } = found;
    if (cart.acceptedQuoteId) return { status: "blocked", reason: "changed" };

    const replay = Effect.fnUntraced(function* (): Effect.fn.Return<PrepareResult | null> {
      if (idempotencyKey === undefined) return null;
      const previous = decodeQuote(
        yield* Effect.promise(() =>
          db
            .prepare(`SELECT terms,customer_id AS customerId FROM commerce_quotes
        WHERE buyer=? AND idempotency_key=?`)
            .bind(buyer, idempotencyKey)
            .first(),
        ),
      );
      if (!previous) return null;
      const quote = previous.terms;
      const now = yield* Clock.currentTimeMillis;
      return quote.cartId === cartId &&
        quote.revision === cart.revision &&
        quote.recipientId === recipientId &&
        previous.customerId === customerId &&
        quote.expiresAt > now
        ? { status: "ready", quote }
        : { status: "blocked", reason: "changed" };
    });

    const previous = yield* replay();
    if (previous) return previous;
    const catalogue = yield* Effect.promise(() => terms(db, cart));
    const gift = giftHash ? yield* Effect.promise(() => findCard(db, giftHash)) : null;
    const result = yield* calculate({
      cart,
      recipientId,
      customerId,
      catalogue,
      gift,
      hooks,
      id: crypto.randomUUID(),
    });
    if (result.status !== "ready") return result;
    const { quote } = result;
    const inserted = yield* Effect.promise(() =>
      db
        .prepare(`INSERT INTO commerce_quotes(id,buyer,cart_id,idempotency_key,customer_id,terms,gift_card_id)
        SELECT ?,buyer,id,?,?,?,? FROM commerce_carts WHERE buyer=? AND id=? AND revision=?
        AND NOT EXISTS (SELECT 1 FROM commerce_purchases WHERE buyer=? AND cart_id=? AND state!='released')
        ON CONFLICT DO NOTHING RETURNING id`)
        .bind(
          quote.id,
          idempotencyKey ?? null,
          customerId,
          encodeTerms(quote),
          gift?.id ?? null,
          buyer,
          cartId,
          cart.revision,
          buyer,
          cartId,
        )
        .first(),
    );
    if (inserted) return result;
    return (yield* replay()) ?? { status: "blocked", reason: "changed" };
  });

  return { cart, saveCart, claimCart, prepare };
}
