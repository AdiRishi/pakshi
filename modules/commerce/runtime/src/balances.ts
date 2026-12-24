import type { Database, Statement } from "@pakshi/runtime";
import { asc, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { giftCards, giftChanges, stock, stockChanges } from "./tables.js";

type Core = Database["Service"];

const cards = ({ db }: Core) =>
  db
    .select({
      id: giftCards.id,
      currency: giftCards.currency,
      balance: giftCards.balance,
      held: giftCards.held,
      available: sql<number>`${giftCards.balance}-${giftCards.held}`.as("available"),
      active: giftCards.active,
      expiresAt: giftCards.expiresAt,
      revision: giftCards.revision,
    })
    .from(giftCards);

export const balances = Effect.fnUntraced(function* (database: Core) {
  const { db, batch } = database;
  const [units, credit] = yield* batch([
    db
      .select({
        variantId: stock.variantId,
        onHand: stock.onHand,
        held: stock.held,
        available: sql<number>`${stock.onHand}-${stock.held}`.as("available"),
        revision: stock.revision,
      })
      .from(stock)
      .orderBy(asc(stock.variantId)),
    cards(database).orderBy(asc(giftCards.id)),
  ]);
  return { stock: units, giftCards: credit };
});

export const findCard = Effect.fnUntraced(function* (database: Core, hash: string) {
  const [card] = yield* database.run(cards(database).where(eq(giftCards.codeHash, hash)));
  return card ?? null;
});

/** The newest change first. */
const history = (
  { db }: Core,
  { kind, reason, quoteId, delta, heldDelta, createdAt }: typeof stockChanges | typeof giftChanges,
) => db.select({ kind, reason, quoteId, delta, heldDelta, createdAt });

export const stockHistory = (database: Core, variantId: string) =>
  database.run(
    history(database, stockChanges)
      .from(stockChanges)
      .where(eq(stockChanges.variantId, variantId))
      .orderBy(sql`rowid DESC`),
  );
export const giftHistory = (database: Core, giftCardId: string) =>
  database.run(
    history(database, giftChanges)
      .from(giftChanges)
      .where(eq(giftChanges.giftCardId, giftCardId))
      .orderBy(sql`rowid DESC`),
  );

/** Moves the stock and gift credit of the purchase that this transition changed, if any. */
export function movements(
  { db }: Core,
  transition: string,
  kind: "hold" | "sale" | "release",
  now: number,
): readonly [Statement, Statement] {
  const units = kind === "sale" ? -1 : 0;
  const held = kind === "hold" ? 1 : -1;
  return [
    db.run(sql`INSERT INTO commerce_stock_changes
        (variant_id,revision,kind,quote_id,delta,held_delta,created_at)
      SELECT json_extract(line.value,'$.variantId'),p.transition,${kind},p.quote_id,
        ${units}*json_extract(line.value,'$.quantity'),${held}*json_extract(line.value,'$.quantity'),${now}
      FROM commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id,
        json_each(q.terms,'$.lines') line
      WHERE p.transition=${transition} AND json_extract(line.value,'$.fulfilment.kind')='physical'`),
    db.run(sql`INSERT INTO commerce_gift_changes
        (gift_card_id,revision,kind,quote_id,delta,held_delta,created_at)
      SELECT q.gift_card_id,p.transition,${kind},p.quote_id,
        ${units}*json_extract(q.terms,'$.giftCard'),${held}*json_extract(q.terms,'$.giftCard'),${now}
      FROM commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id
      WHERE p.transition=${transition} AND json_extract(q.terms,'$.giftCard')>0`),
  ];
}
