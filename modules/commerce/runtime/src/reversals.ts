import type { Payments, QuoteRestock, QuoteSource } from "@pakshi/payment-service";
import type { Database, DatabaseError, Invocation, JobError } from "@pakshi/runtime";
import type { SaveResult } from "@repo/commerce-contract";
import { sql } from "drizzle-orm";
import { Clock, Effect } from "effect";

import { moveCredit, moveStock } from "./balances.js";
import { distinct } from "./pricing.js";
import { write } from "./writes.js";

export function reversalOperations(
  database: Database["Service"],
  { stocked }: Payments["Service"],
) {
  const restock = Effect.fnUntraced(function* (
    data: QuoteRestock,
  ): Effect.fn.Return<SaveResult, DatabaseError | JobError, Invocation> {
    const now = yield* Clock.currentTimeMillis;
    if (!distinct(data.lines)) return { status: "invalid" };
    const { quoteId, reason } = data;
    const lines = JSON.stringify(data.lines);
    const wake = yield* stocked;
    return yield* write(database, {
      operation: "restock",
      owner: quoteId,
      input: data,
      condition: sql`NOT EXISTS (
        SELECT 1 FROM json_each(${lines}) line WHERE NOT EXISTS (
          SELECT 1 FROM commerce_stock s WHERE s.variant_id=json_extract(line.value,'$.variantId')
          AND s.on_hand+json_extract(line.value,'$.quantity')<=9007199254740991
          AND json_extract(line.value,'$.quantity')<=(
            SELECT -SUM(delta) FROM commerce_stock_changes
            WHERE variant_id=s.variant_id AND quote_id=${quoteId} AND kind IN ('sale','return','refund'))))`,
      statements: (revision, saved) => [
        ...moveStock(
          database,
          { revision, kind: reason, quoteId, now },
          sql`SELECT json_extract(value,'$.variantId'),json_extract(value,'$.quantity'),0
            FROM json_each(${lines}) WHERE ${saved}`,
        ),
        wake,
      ],
    });
  });

  const refundGift = Effect.fnUntraced(function* (data: Parameters<QuoteSource["refundGift"]>[0]) {
    const { quoteId, amount } = data;
    const now = yield* Clock.currentTimeMillis;
    return yield* write(database, {
      operation: "refundGift",
      owner: quoteId,
      input: data,
      condition: sql`EXISTS (SELECT 1 FROM commerce_quotes q JOIN commerce_gift_cards g ON g.id=q.gift_card_id
        WHERE q.id=${quoteId} AND g.balance+${amount}<=9007199254740991 AND ${amount}<=(
          SELECT -SUM(delta) FROM commerce_gift_changes WHERE quote_id=q.id AND kind IN ('sale','refund')))`,
      statements: (revision, saved) =>
        moveCredit(
          database,
          { revision, kind: "refund", quoteId, now },
          sql`SELECT gift_card_id,${amount},0
            FROM commerce_quotes WHERE id=${quoteId} AND ${saved}`,
        ),
    });
  });

  return { restock, refundGift };
}
