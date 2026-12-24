import { RefundGift, Restock } from "@repo/commerce-contract";
import { Schema } from "effect";

import { distinct } from "./pricing.js";
import { command, guard, write, type Database } from "./writes.js";

const encodeLines = Schema.encodeSync(Schema.fromJsonString(Restock.fields.lines));

export function reversalOperations(db: Database) {
  const restock = command(Restock, async (data, now) => {
    if (!distinct(data.lines)) return { status: "invalid" };
    const lines = encodeLines(data.lines);
    return write(db, {
      operation: "restock",
      owner: data.quoteId,
      input: data,
      condition: `NOT EXISTS (
        SELECT 1 FROM json_each(?) line WHERE NOT EXISTS (
          SELECT 1 FROM commerce_stock s WHERE s.variant_id=json_extract(line.value,'$.variantId')
          AND s.on_hand+json_extract(line.value,'$.quantity')<=9007199254740991
          AND json_extract(line.value,'$.quantity')<=(
            SELECT -SUM(delta) FROM commerce_stock_changes
            WHERE variant_id=s.variant_id AND quote_id=? AND kind IN ('sale','return','refund'))))`,
      params: [lines, data.quoteId],
      statements: (revision) => [
        db
          .prepare(`INSERT INTO commerce_stock_changes
            (variant_id,revision,kind,quote_id,delta,held_delta,created_at)
          SELECT json_extract(value,'$.variantId'),?,?,?,json_extract(value,'$.quantity'),0,?
          FROM json_each(?) WHERE ${guard}`)
          .bind(revision, data.reason, data.quoteId, now, lines, revision),
      ],
    });
  });

  const refundGift = command(RefundGift, (data, now) =>
    write(db, {
      operation: "refundGift",
      owner: data.quoteId,
      input: data,
      condition: `EXISTS (SELECT 1 FROM commerce_quotes q JOIN commerce_gift_cards g ON g.id=q.gift_card_id
        WHERE q.id=? AND g.balance+?<=9007199254740991 AND ?<=(
          SELECT -SUM(delta) FROM commerce_gift_changes WHERE quote_id=q.id AND kind IN ('sale','refund')))`,
      params: [data.quoteId, data.amount, data.amount],
      statements: (revision) => [
        db
          .prepare(`INSERT INTO commerce_gift_changes
            (gift_card_id,revision,kind,quote_id,delta,held_delta,created_at)
          SELECT gift_card_id,?,'refund',id,?,0,? FROM commerce_quotes WHERE id=? AND ${guard}`)
          .bind(revision, data.amount, now, data.quoteId, revision),
      ],
    }),
  );

  return { restock, refundGift };
}
