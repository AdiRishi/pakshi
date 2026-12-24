import type { Database, DatabaseError, Invocation, SiteUser } from "@pakshi/runtime";
import {
  Quote,
  type Cart,
  type CartQuery,
  type ClaimCart,
  type PrepareResult,
  type SaveCart,
  type SaveResult,
} from "@repo/commerce-contract";
import { accountContact, type Contact } from "@repo/quotes";
import { and, eq, sql } from "drizzle-orm";
import { Clock, Effect, Schema } from "effect";

import { findCard } from "./balances.js";
import { terms } from "./catalogue.js";
import type { Belongs } from "./price-lists.js";
import { calculate, distinct, type DiscountFor } from "./pricing.js";
import { carts, purchases, quotes } from "./tables.js";
import { digest, write } from "./writes.js";

/** Each cart revision sells once. Releasing a purchase moves the cart to a new revision. */
export const cartClaimed = sql`EXISTS (SELECT 1 FROM commerce_purchases p WHERE p.buyer=c.buyer
  AND p.cart_id=c.id AND p.revision=c.revision)`;

interface CartKey extends CartQuery {
  readonly buyer: string;
}
interface Preparation extends CartKey {
  readonly idempotencyKey?: string | undefined;
  /** Whoever gets the recordings, and whoever a personal discount is for. */
  readonly recipientId: string | null;
  readonly customerId: string | null;
  readonly user: SiteUser | null;
  readonly belongs: Belongs;
}

export const quoteTerms = Schema.fromJsonString(Quote);
const encodeTerms = Schema.encodeSync(quoteTerms);

export function cartOperations(database: Database["Service"], discountFor: DiscountFor) {
  const { db, run, batch } = database;

  const read = Effect.fnUntraced(function* ({ buyer, cartId }: CartKey) {
    const [row] = yield* run(
      db
        .select({
          cartId: carts.id,
          revision: carts.revision,
          details: carts.details,
          giftHash: carts.giftHash,
          acceptedQuoteId: purchases.quoteId,
        })
        .from(carts)
        .leftJoin(
          purchases,
          and(
            eq(purchases.buyer, carts.buyer),
            eq(purchases.cartId, carts.id),
            eq(purchases.revision, carts.revision),
          ),
        )
        .where(and(eq(carts.buyer, buyer), eq(carts.id, cartId))),
    );
    if (!row) return null;
    const { details, giftHash, ...fields } = row;
    return {
      cart: { ...fields, ...details, hasGiftCard: giftHash !== null } satisfies Cart,
      giftHash,
    };
  });

  const cart = (key: CartKey) => Effect.map(read(key), (found) => found?.cart ?? null);

  const saveCart = Effect.fnUntraced(function* (
    data: SaveCart & { readonly buyer: string },
  ): Effect.fn.Return<SaveResult, DatabaseError> {
    const { buyer, cartId, giftCardCode, lines } = data;
    const { market, currency, delivery, contact, discountCode } = data;
    if (!distinct(lines)) return { status: "invalid" };
    const details = JSON.stringify({ market, currency, lines, delivery, contact, discountCode });
    const hash = giftCardCode ? yield* digest(giftCardCode) : null;
    const now = yield* Clock.currentTimeMillis;
    return yield* write(database, {
      operation: "saveCart",
      owner: buyer,
      input: data,
      condition: sql`(SELECT revision FROM commerce_carts WHERE buyer=${buyer} AND id=${cartId}) IS ${data.revision}
          AND NOT EXISTS (SELECT 1 FROM commerce_carts c
            WHERE c.buyer=${buyer} AND c.id=${cartId} AND ${cartClaimed})`,
      statements: (revision, saved) => [
        db.run(sql`INSERT INTO commerce_carts(buyer,id,revision,details,gift_hash,saved_at)
            SELECT ${buyer},${cartId},${revision},${details},${hash},${now} WHERE ${saved}
            ON CONFLICT(buyer,id) DO UPDATE SET revision=excluded.revision,details=excluded.details,
            saved_at=excluded.saved_at,
            gift_hash=CASE WHEN ${Number(giftCardCode === undefined)} THEN gift_hash ELSE excluded.gift_hash END`),
      ],
    });
  });

  const claimCart = Effect.fnUntraced(function* (
    data: ClaimCart & { readonly buyer: string; readonly guest: string },
  ) {
    const { buyer, guest, cartId, revision } = data;
    const now = yield* Clock.currentTimeMillis;
    return yield* write(database, {
      operation: "claimCart",
      owner: buyer,
      input: { ...data, idempotencyKey: revision },
      condition: sql`EXISTS (SELECT 1 FROM commerce_carts c
          WHERE c.buyer=${guest} AND c.id=${cartId} AND c.revision=${revision}
          AND json_array_length(c.details,'$.lines')>0 AND NOT ${cartClaimed})
        AND NOT EXISTS (SELECT 1 FROM commerce_carts WHERE buyer=${buyer} AND id=${cartId})`,
      statements: (next, saved) => [
        db.run(sql`INSERT INTO commerce_carts(buyer,id,revision,details,gift_hash,saved_at)
          SELECT ${buyer},id,${next},details,gift_hash,${now} FROM commerce_carts
          WHERE buyer=${guest} AND id=${cartId} AND ${saved}`),
        // Earlier quotes still refer to this row. Clear the guest's details and invalidate those quotes.
        db.run(sql`UPDATE commerce_carts SET revision=${crypto.randomUUID()},gift_hash=NULL,
          details=json_set(json_remove(details,'$.delivery','$.contact','$.discountCode'),'$.lines',json_array())
          WHERE buyer=${guest} AND id=${cartId} AND ${saved}`),
      ],
    });
  });

  const prepare = Effect.fnUntraced(function* (
    request: Preparation,
  ): Effect.fn.Return<PrepareResult, Error, Invocation> {
    const { buyer, cartId, idempotencyKey, recipientId, customerId, user, belongs } = request;
    const found = yield* read(request);
    if (!found) return { status: "blocked", reason: "missing" };
    const { cart, giftHash } = found;
    if (cart.acceptedQuoteId) return { status: "blocked", reason: "changed" };

    const replay = Effect.fnUntraced(function* (): Effect.fn.Return<
      PrepareResult | null,
      DatabaseError
    > {
      if (idempotencyKey === undefined) return null;
      const [previous] = yield* run(
        db
          .select({ terms: quotes.terms, customerId: quotes.customerId })
          .from(quotes)
          .where(and(eq(quotes.buyer, buyer), eq(quotes.idempotencyKey, idempotencyKey))),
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
    const catalogue = yield* terms(database, cart, belongs);
    const gift = giftHash ? yield* findCard(database, giftHash) : null;
    const contact: Contact | null = cart.contact ?? (user && accountContact(user));
    const result = yield* calculate({
      cart,
      contact,
      recipientId,
      customerId,
      catalogue,
      gift,
      discountFor,
      id: crypto.randomUUID(),
    });
    if (result.status !== "ready") return result;
    const { quote } = result;
    const [inserted] = yield* run(
      db.all(sql`INSERT INTO commerce_quotes(id,buyer,cart_id,idempotency_key,customer_id,terms,gift_card_id)
        SELECT ${quote.id},c.buyer,c.id,${idempotencyKey ?? null},${customerId},${encodeTerms(quote)},${gift?.id ?? null}
        FROM commerce_carts c
        WHERE c.buyer=${buyer} AND c.id=${cartId} AND c.revision=${cart.revision} AND NOT ${cartClaimed}
        ON CONFLICT DO NOTHING RETURNING id`),
    );
    if (inserted) return result;
    return (yield* replay()) ?? { status: "blocked", reason: "changed" };
  });

  /**
   * Deletes the baskets that nobody has changed for 30 days, with their addresses. One that became
   * a purchase stays until Payments forgets its checkout.
   */
  const forget = Effect.gen(function* () {
    const before = (yield* Clock.currentTimeMillis) - 30 * 24 * 60 * 60_000;
    yield* batch([
      db.run(sql`DELETE FROM commerce_quotes AS q WHERE json_extract(terms,'$.expiresAt')<${before}
        AND NOT EXISTS (SELECT 1 FROM commerce_purchases WHERE quote_id=q.id)`),
      db.run(sql`DELETE FROM commerce_carts AS c WHERE saved_at<${before}
        AND NOT EXISTS (SELECT 1 FROM commerce_quotes WHERE buyer=c.buyer AND cart_id=c.id)`),
    ]);
  });

  return { cart, saveCart, claimCart, prepare, forget };
}
