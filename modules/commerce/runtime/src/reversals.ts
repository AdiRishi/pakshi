import type { Database } from "@pakshi/runtime";
import { RefundGift, Restock } from "@repo/commerce-contract";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { distinct } from "./pricing.js";
import { command, write } from "./writes.js";

export function reversalOperations(database: Database["Service"]) {
  const { db } = database;
  const restock = command(Restock, (data, now) => {
    if (!distinct(data.lines)) return Effect.succeed({ status: "invalid" });
    const { quoteId, reason } = data;
    const lines = JSON.stringify(data.lines);
    return write(database, {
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
        db.run(sql`INSERT INTO commerce_stock_changes
            (variant_id,revision,kind,quote_id,delta,held_delta,created_at)
          SELECT json_extract(value,'$.variantId'),${revision},${reason},${quoteId},
            json_extract(value,'$.quantity'),0,${now}
          FROM json_each(${lines}) WHERE ${saved}`),
      ],
    });
  });

  const refundGift = command(RefundGift, (data, now) => {
    const { quoteId, amount } = data;
    return write(database, {
      operation: "refundGift",
      owner: quoteId,
      input: data,
      condition: sql`EXISTS (SELECT 1 FROM commerce_quotes q JOIN commerce_gift_cards g ON g.id=q.gift_card_id
        WHERE q.id=${quoteId} AND g.balance+${amount}<=9007199254740991 AND ${amount}<=(
          SELECT -SUM(delta) FROM commerce_gift_changes WHERE quote_id=q.id AND kind IN ('sale','refund')))`,
      statements: (revision, saved) => [
        db.run(sql`INSERT INTO commerce_gift_changes
            (gift_card_id,revision,kind,quote_id,delta,held_delta,created_at)
          SELECT gift_card_id,${revision},'refund',id,${amount},0,${now}
          FROM commerce_quotes WHERE id=${quoteId} AND ${saved}`),
      ],
    });
  });

  return { restock, refundGift };
}
