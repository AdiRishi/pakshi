import type { Database, Statement } from "@pakshi/runtime";
import type { BalanceChange } from "@repo/commerce-contract";
import { asc, eq, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

import { giftCards, giftChanges, stock, stockChanges } from "./tables.js";

type Core = Database["Service"];

interface Move {
  readonly revision: string;
  readonly kind: BalanceChange["kind"];
  readonly reason?: string;
  readonly quoteId?: string;
  readonly now: number;
}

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

/**
 * Records stock changes and adds them to the counts. `changes` selects a variant, the change of
 * the count and the change of what is held. Each variant can appear once for each revision.
 */
export const moveStock = (
  { db }: Core,
  { revision, kind, reason, quoteId, now }: Move,
  changes: SQL,
): readonly Statement[] => [
  db.run(sql`INSERT INTO commerce_stock_changes
      (variant_id,delta,held_delta,revision,kind,reason,quote_id,created_at)
    SELECT *,${revision},${kind},${reason ?? null},${quoteId ?? null},${now} FROM (${changes})`),
  db.run(sql`UPDATE commerce_stock AS s
    SET on_hand=s.on_hand+c.delta,held=s.held+c.held_delta,revision=c.revision
    FROM commerce_stock_changes c WHERE c.revision=${revision} AND c.variant_id=s.variant_id`),
];

/** The same for gift credit. `changes` selects a card. */
export const moveCredit = (
  { db }: Core,
  { revision, kind, reason, quoteId, now }: Move,
  changes: SQL,
): readonly Statement[] => [
  db.run(sql`INSERT INTO commerce_gift_changes
      (gift_card_id,delta,held_delta,revision,kind,reason,quote_id,created_at)
    SELECT *,${revision},${kind},${reason ?? null},${quoteId ?? null},${now} FROM (${changes})`),
  db.run(sql`UPDATE commerce_gift_cards AS g
    SET balance=g.balance+c.delta,held=g.held+c.held_delta,revision=c.revision
    FROM commerce_gift_changes c WHERE c.revision=${revision} AND c.gift_card_id=g.id`),
];

/** Moves the goods and the gift credit of the purchase whose transition is `revision`, if any. */
export function movements(
  database: Core,
  move: Move & { readonly kind: "hold" | "sale" | "release"; readonly quoteId: string },
): readonly Statement[] {
  const units = move.kind === "sale" ? -1 : 0;
  const held = move.kind === "hold" ? 1 : -1;
  const purchase = sql`commerce_purchases p JOIN commerce_quotes q ON q.id=p.quote_id`;
  const quantity = sql`json_extract(line.value,'$.quantity')`;
  const credit = sql`json_extract(q.terms,'$.giftCard')`;
  return [
    ...moveStock(
      database,
      move,
      sql`SELECT json_extract(line.value,'$.variantId'),${units}*${quantity},${held}*${quantity}
        FROM ${purchase},json_each(q.terms,'$.lines') line
        WHERE p.transition=${move.revision} AND json_extract(line.value,'$.fulfilment.kind')='physical'`,
    ),
    ...moveCredit(
      database,
      move,
      sql`SELECT q.gift_card_id,${units}*${credit},${held}*${credit}
        FROM ${purchase} WHERE p.transition=${move.revision} AND ${credit}>0`,
    ),
  ];
}
