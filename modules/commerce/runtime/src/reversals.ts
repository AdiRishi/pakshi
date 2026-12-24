import type { Payments } from "@pakshi/payment-service";
import type { Database, DatabaseError, Invocation, JobError } from "@pakshi/runtime";
import { RefundGift, Restock, type SaveResult } from "@repo/commerce-contract";
import { sql } from "drizzle-orm";
import { Clock, Effect, Option, Schema } from "effect";

import { moveCredit, moveStock } from "./balances.js";
import { distinct } from "./pricing.js";
import { write } from "./writes.js";

function command<A, E, R>(
  schema: Schema.Codec<A>,
  run: (input: A, now: number) => Effect.Effect<SaveResult, E, R>,
) {
  const parse = Schema.decodeUnknownOption(schema, { onExcessProperty: "error" });
  return Effect.fnUntraced(function* (input: A): Effect.fn.Return<SaveResult, E, R> {
    const data = parse(input);
    if (Option.isNone(data)) return { status: "invalid" };
    return yield* run(data.value, yield* Clock.currentTimeMillis);
  });
}

export function reversalOperations(
  database: Database["Service"],
  { stocked }: Payments["Service"],
) {
  const restock = command(
    Restock,
    Effect.fnUntraced(function* (data, now): Effect.fn.Return<
      SaveResult,
      DatabaseError | JobError,
      Invocation
    > {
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
    }),
  );

  const refundGift = command(RefundGift, (data, now) => {
    const { quoteId, amount } = data;
    return write(database, {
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
