import type { D1Database } from "@cloudflare/workers-types";
import type { Database, Statement } from "@pakshi/runtime";
import { BalanceChange, GiftCard, Stock } from "@repo/commerce-contract";
import { sql } from "drizzle-orm";
import { Schema } from "effect";

export const tables = [
  `CREATE TABLE IF NOT EXISTS commerce_stock (
    variant_id TEXT PRIMARY KEY REFERENCES commerce_variants(id),
    on_hand INTEGER NOT NULL DEFAULT 0 CHECK (on_hand BETWEEN 0 AND 9007199254740991),
    held INTEGER NOT NULL DEFAULT 0 CHECK (held BETWEEN 0 AND on_hand),
    revision TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_stock_changes (
    variant_id TEXT NOT NULL REFERENCES commerce_stock(variant_id),
    revision TEXT NOT NULL, kind TEXT NOT NULL, reason TEXT, quote_id TEXT,
    delta INTEGER NOT NULL, held_delta INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(variant_id,revision)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS commerce_stock_returns ON commerce_stock_changes(quote_id,variant_id,kind)`,
  `CREATE TRIGGER IF NOT EXISTS commerce_apply_stock AFTER INSERT ON commerce_stock_changes
    BEGIN UPDATE commerce_stock SET on_hand=on_hand+NEW.delta, held=held+NEW.held_delta,
      revision=NEW.revision WHERE variant_id=NEW.variant_id; END`,
  `CREATE TABLE IF NOT EXISTS commerce_gift_cards (
    id TEXT PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL, currency TEXT NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND 9007199254740991),
    held INTEGER NOT NULL DEFAULT 0 CHECK (held BETWEEN 0 AND balance),
    active INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, revision TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_gift_changes (
    gift_card_id TEXT NOT NULL REFERENCES commerce_gift_cards(id),
    revision TEXT NOT NULL, kind TEXT NOT NULL, reason TEXT, quote_id TEXT,
    delta INTEGER NOT NULL, held_delta INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(gift_card_id,revision)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS commerce_gift_refunds ON commerce_gift_changes(quote_id,kind)`,
  `CREATE TRIGGER IF NOT EXISTS commerce_apply_gift AFTER INSERT ON commerce_gift_changes
    BEGIN UPDATE commerce_gift_cards SET balance=balance+NEW.delta, held=held+NEW.held_delta,
      revision=NEW.revision WHERE id=NEW.gift_card_id; END`,
];

type Client = Pick<D1Database, "prepare" | "batch">;
const stock = Schema.decodeUnknownSync(Schema.Array(Stock));
const card = Schema.Struct({ ...GiftCard.fields, active: Schema.BooleanFromBit });
const giftCards = Schema.decodeUnknownSync(Schema.Array(card));
const giftCard = Schema.decodeUnknownSync(Schema.NullOr(card));
const changes = Schema.decodeUnknownSync(Schema.Array(BalanceChange));
const cards = `SELECT id,currency,balance,held,balance-held AS available,
  active,expires_at AS expiresAt,revision FROM commerce_gift_cards`;

export async function balances(db: Client) {
  const [units, credit] = await db.batch([
    db.prepare(`SELECT variant_id AS variantId,on_hand AS onHand,held,on_hand-held AS available,revision
      FROM commerce_stock ORDER BY variant_id`),
    db.prepare(cards + " ORDER BY id"),
  ]);
  return { stock: stock(units?.results), giftCards: giftCards(credit?.results) };
}

export async function findCard(db: Client, hash: string) {
  return giftCard(
    await db
      .prepare(cards + " WHERE code_hash=?")
      .bind(hash)
      .first(),
  );
}

const history =
  "SELECT kind,reason,quote_id AS quoteId,delta,held_delta AS heldDelta,created_at AS createdAt";
export async function stockChanges(db: Client, id: string) {
  return changes(
    (
      await db
        .prepare(history + " FROM commerce_stock_changes WHERE variant_id=? ORDER BY rowid DESC")
        .bind(id)
        .all()
    ).results,
  );
}
export async function giftChanges(db: Client, id: string) {
  return changes(
    (
      await db
        .prepare(history + " FROM commerce_gift_changes WHERE gift_card_id=? ORDER BY rowid DESC")
        .bind(id)
        .all()
    ).results,
  );
}

/** Moves the stock and gift credit of the purchase that this transition changed, if any. */
export function movements(
  { db }: Database["Service"],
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
