import type { Database, DatabaseError } from "@pakshi/runtime";
import {
  CartQuery,
  ClaimCart,
  DiscountInput,
  Prepare,
  Quote,
  SaveCart,
  type Cart,
  type PrepareResult,
} from "@repo/commerce-contract";
import { and, eq, sql } from "drizzle-orm";
import { Clock, Effect, Option, Schema } from "effect";

import { findCard } from "./balances.js";
import { terms } from "./catalogue.js";
import { calculate, distinct, type DiscountHook } from "./pricing.js";
import { carts, purchases, quotes } from "./tables.js";
import { command, digest, write } from "./writes.js";

/** Each cart revision sells once. Releasing a purchase moves the cart to a new revision. */
export const cartClaimed = sql`EXISTS (SELECT 1 FROM commerce_purchases p WHERE p.buyer=c.buyer
  AND p.cart_id=c.id AND p.revision=c.revision)`;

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

export const quoteTerms = Schema.fromJsonString(Quote);
const encodeTerms = Schema.encodeSync(quoteTerms);

export function cartOperations(
  database: Database["Service"],
  hooks: ReadonlyMap<string, DiscountHook>,
) {
  const { db, run } = database;

  const read = Effect.fnUntraced(function* ({ buyer, cartId }: typeof Get.Type) {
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

  const cart = Effect.fnUntraced(function* (
    input: typeof Get.Type,
  ): Effect.fn.Return<Cart | null, DatabaseError> {
    const data = getInput(input);
    if (Option.isNone(data)) return null;
    return (yield* read(data.value))?.cart ?? null;
  });

  const saveCart = command(
    Save,
    Effect.fnUntraced(function* (data) {
      const { buyer, cartId, giftCardCode, lines, market, currency, delivery, discountCode } = data;
      if (!distinct(lines)) return { status: "invalid" } as const;
      const details = JSON.stringify({ market, currency, lines, delivery, discountCode });
      const hash = giftCardCode ? yield* digest(giftCardCode) : null;
      return yield* write(database, {
        operation: "saveCart",
        owner: buyer,
        input: data,
        condition: sql`(SELECT revision FROM commerce_carts WHERE buyer=${buyer} AND id=${cartId}) IS ${data.revision}
          AND NOT EXISTS (SELECT 1 FROM commerce_carts c
            WHERE c.buyer=${buyer} AND c.id=${cartId} AND ${cartClaimed})`,
        statements: (revision, saved) => [
          db.run(sql`INSERT INTO commerce_carts(buyer,id,revision,details,gift_hash)
            SELECT ${buyer},${cartId},${revision},${details},${hash} WHERE ${saved}
            ON CONFLICT(buyer,id) DO UPDATE SET revision=excluded.revision,details=excluded.details,
            gift_hash=CASE WHEN ${Number(giftCardCode === undefined)} THEN gift_hash ELSE excluded.gift_hash END`),
        ],
      });
    }),
  );

  const claimCart = command(Claim, (data) => {
    const { buyer, guest, cartId, revision } = data;
    return write(database, {
      operation: "claimCart",
      owner: buyer,
      input: { ...data, idempotencyKey: revision },
      condition: sql`EXISTS (SELECT 1 FROM commerce_carts c
          WHERE c.buyer=${guest} AND c.id=${cartId} AND c.revision=${revision}
          AND json_array_length(c.details,'$.lines')>0 AND NOT ${cartClaimed})
        AND NOT EXISTS (SELECT 1 FROM commerce_carts WHERE buyer=${buyer} AND id=${cartId})`,
      statements: (next, saved) => [
        db.run(sql`INSERT INTO commerce_carts(buyer,id,revision,details,gift_hash)
          SELECT ${buyer},id,${next},details,gift_hash FROM commerce_carts
          WHERE buyer=${guest} AND id=${cartId} AND ${saved}`),
        // Earlier quotes still refer to this row. Clear the guest's details and invalidate those quotes.
        db.run(sql`UPDATE commerce_carts SET revision=${crypto.randomUUID()},gift_hash=NULL,
          details=json_set(json_remove(details,'$.delivery','$.discountCode'),'$.lines',json_array())
          WHERE buyer=${guest} AND id=${cartId} AND ${saved}`),
      ],
    });
  });

  const prepare = Effect.fnUntraced(function* (
    input: typeof PrepareCart.Type,
  ): Effect.fn.Return<PrepareResult, DatabaseError> {
    const data = prepareInput(input);
    if (Option.isNone(data)) return { status: "blocked", reason: "invalid" };
    const { buyer, cartId, idempotencyKey } = data.value;
    const recipientId = data.value.recipientId ?? null;
    const customerId = data.value.customerId ?? null;
    const found = yield* read(data.value);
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
    const catalogue = yield* terms(database, cart);
    const gift = giftHash ? yield* findCard(database, giftHash) : null;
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

  return { cart, saveCart, claimCart, prepare };
}
