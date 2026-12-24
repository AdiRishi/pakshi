import type { Cart, Discount, Fulfilment, Quote, TaxRule } from "@repo/commerce-contract";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Where staff put something in a list. A new one goes last. */
const position = integer("position").notNull();

export const categories = sqliteTable("commerce_categories", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  position,
  revision: text("revision").notNull(),
});

export const products = sqliteTable("commerce_products", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
  position,
  revision: text("revision").notNull(),
});

export const productCategories = sqliteTable("commerce_product_categories", {
  productId: text("product_id").notNull(),
  categoryId: text("category_id").notNull(),
});

export const productImages = sqliteTable("commerce_product_images", {
  productId: text("product_id").notNull(),
  position,
  imageId: text("image_id").notNull(),
});

export const variants = sqliteTable("commerce_variants", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull(),
  title: text("title").notNull(),
  sku: text("sku"),
  position,
  fulfilment: text("fulfilment", { mode: "json" }).$type<Fulfilment>().notNull(),
  taxClass: text("tax_class").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
  revision: text("revision").notNull(),
});

export const prices = sqliteTable("commerce_prices", {
  variantId: text("variant_id").notNull(),
  market: text("market").notNull(),
  currency: text("currency").notNull(),
  amount: integer("amount").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
  revision: text("revision").notNull(),
});

export const priceLists = sqliteTable("commerce_price_lists", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  percentOff: integer("percent_off"),
  everything: integer("everything", { mode: "boolean" }).notNull(),
  /** Only for customers who can open this in Access. Null for everyone. */
  audience: text("audience"),
  startsAt: integer("starts_at"),
  endsAt: integer("ends_at"),
  active: integer("active", { mode: "boolean" }).notNull(),
  createdAt: integer("created_at").notNull(),
  revision: text("revision").notNull(),
});

export const listPrices = sqliteTable("commerce_list_prices", {
  id: text("id").primaryKey(),
  listId: text("list_id").notNull(),
  variantId: text("variant_id").notNull(),
  market: text("market").notNull(),
  currency: text("currency").notNull(),
  amount: integer("amount").notNull(),
  createdAt: integer("created_at").notNull(),
  revision: text("revision").notNull(),
});

export const tax = sqliteTable("commerce_tax", {
  market: text("market").notNull(),
  currency: text("currency").notNull(),
  country: text("country").notNull(),
  mode: text("mode", { enum: ["inclusive", "exclusive"] }).notNull(),
  rates: text("rates", { mode: "json" }).$type<TaxRule["rates"]>().notNull(),
  taxShipping: integer("tax_shipping", { mode: "boolean" }).notNull(),
  revision: text("revision").notNull(),
});

export const shipping = sqliteTable("commerce_shipping", {
  market: text("market").notNull(),
  currency: text("currency").notNull(),
  id: text("id").notNull(),
  kind: text("kind", { enum: ["collection", "shipping"] }).notNull(),
  label: text("label").notNull(),
  amount: integer("amount").notNull(),
  freeAbove: integer("free_above"),
  active: integer("active", { mode: "boolean" }).notNull(),
  revision: text("revision").notNull(),
});

export const discounts = sqliteTable("commerce_discounts", {
  market: text("market").notNull(),
  currency: text("currency").notNull(),
  code: text("code").notNull(),
  label: text("label").notNull(),
  minimumSubtotal: integer("minimum_subtotal").notNull(),
  benefit: text("benefit", { mode: "json" }).$type<Discount["benefit"]>().notNull(),
  startsAt: integer("starts_at"),
  endsAt: integer("ends_at"),
  active: integer("active", { mode: "boolean" }).notNull(),
  revision: text("revision").notNull(),
});

export const stock = sqliteTable("commerce_stock", {
  variantId: text("variant_id").primaryKey(),
  onHand: integer("on_hand").notNull().default(0),
  held: integer("held").notNull().default(0),
  revision: text("revision").notNull(),
});

const change = {
  revision: text("revision").notNull(),
  kind: text("kind", {
    enum: ["adjustment", "issue", "hold", "sale", "release", "refund", "return"],
  }).notNull(),
  reason: text("reason"),
  quoteId: text("quote_id"),
  delta: integer("delta").notNull(),
  heldDelta: integer("held_delta").notNull(),
  createdAt: integer("created_at").notNull(),
};
export const stockChanges = sqliteTable("commerce_stock_changes", {
  variantId: text("variant_id").notNull(),
  ...change,
});

export const giftCards = sqliteTable("commerce_gift_cards", {
  id: text("id").primaryKey(),
  /** Commerce never saves the code, which is worth money to whoever knows it. */
  codeHash: text("code_hash").notNull(),
  currency: text("currency").notNull(),
  balance: integer("balance").notNull().default(0),
  held: integer("held").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  expiresAt: integer("expires_at"),
  revision: text("revision").notNull(),
});
export const giftChanges = sqliteTable("commerce_gift_changes", {
  giftCardId: text("gift_card_id").notNull(),
  ...change,
});

export type CartDetails = Pick<
  Cart,
  "market" | "currency" | "lines" | "delivery" | "contact" | "discountCode"
>;
export const carts = sqliteTable("commerce_carts", {
  buyer: text("buyer").notNull(),
  id: text("id").notNull(),
  revision: text("revision").notNull(),
  details: text("details", { mode: "json" }).$type<CartDetails>().notNull(),
  giftHash: text("gift_hash"),
  savedAt: integer("saved_at").notNull(),
});

export const quotes = sqliteTable("commerce_quotes", {
  id: text("id").primaryKey(),
  buyer: text("buyer").notNull(),
  cartId: text("cart_id").notNull(),
  idempotencyKey: text("idempotency_key"),
  customerId: text("customer_id"),
  terms: text("terms", { mode: "json" }).$type<Quote>().notNull(),
  giftCardId: text("gift_card_id"),
});

export const purchases = sqliteTable("commerce_purchases", {
  quoteId: text("quote_id").primaryKey(),
  buyer: text("buyer").notNull(),
  cartId: text("cart_id").notNull(),
  /** The cart's revision when the buyer accepted the quote. */
  revision: text("revision").notNull(),
  checkoutId: text("checkout_id"),
  state: text("state", { enum: ["held", "paid", "released"] }).notNull(),
  /** Changes with the state. The balance changes that go with it have this as their revision. */
  transition: text("transition").notNull(),
});

const receipts = `CREATE TABLE commerce_writes (
  operation TEXT NOT NULL, owner TEXT NOT NULL, idempotency_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL, revision TEXT UNIQUE NOT NULL,
  PRIMARY KEY(operation,owner,idempotency_key)
) STRICT`;

export const migrations = [
  [
    receipts,
    `CREATE TABLE commerce_categories (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, position INTEGER NOT NULL, revision TEXT NOT NULL
  ) STRICT`,
    `CREATE TABLE commerce_products (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
    active INTEGER NOT NULL, position INTEGER NOT NULL, revision TEXT NOT NULL
  ) STRICT`,
    `CREATE TABLE commerce_product_categories (
    product_id TEXT NOT NULL REFERENCES commerce_products(id),
    category_id TEXT NOT NULL REFERENCES commerce_categories(id),
    PRIMARY KEY(product_id,category_id)
  ) STRICT`,
    `CREATE INDEX commerce_category_products ON commerce_product_categories(category_id)`,
    `CREATE TABLE commerce_product_images (
    product_id TEXT NOT NULL REFERENCES commerce_products(id),
    position INTEGER NOT NULL, image_id TEXT NOT NULL,
    PRIMARY KEY(product_id,position)
  ) STRICT`,
    `CREATE INDEX commerce_image_products ON commerce_product_images(image_id)`,
    `CREATE TABLE commerce_variants (
    id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES commerce_products(id),
    title TEXT NOT NULL, sku TEXT, sku_key TEXT UNIQUE, position INTEGER NOT NULL,
    fulfilment TEXT NOT NULL, tax_class TEXT NOT NULL, active INTEGER NOT NULL, revision TEXT NOT NULL
  ) STRICT`,
    `CREATE TABLE commerce_prices (
    variant_id TEXT NOT NULL REFERENCES commerce_variants(id),
    market TEXT NOT NULL, currency TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
    active INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency,variant_id)
  ) STRICT`,
    `CREATE TABLE commerce_price_lists (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, percent_off INTEGER CHECK (percent_off BETWEEN 1 AND 99),
    everything INTEGER NOT NULL, audience TEXT, starts_at INTEGER, ends_at INTEGER,
    active INTEGER NOT NULL, created_at INTEGER NOT NULL, revision TEXT NOT NULL
  ) STRICT`,
    `CREATE TABLE commerce_list_products (
    list_id TEXT NOT NULL REFERENCES commerce_price_lists(id),
    product_id TEXT NOT NULL REFERENCES commerce_products(id),
    PRIMARY KEY(list_id,product_id)
  ) STRICT`,
    `CREATE TABLE commerce_list_prices (
    id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES commerce_price_lists(id),
    variant_id TEXT NOT NULL, market TEXT NOT NULL, currency TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0), created_at INTEGER NOT NULL, revision TEXT NOT NULL,
    UNIQUE(list_id,market,currency,variant_id),
    FOREIGN KEY(market,currency,variant_id) REFERENCES commerce_prices(market,currency,variant_id)
  ) STRICT`,
    `CREATE TABLE commerce_tax (
    market TEXT NOT NULL, currency TEXT NOT NULL, country TEXT NOT NULL, mode TEXT NOT NULL,
    rates TEXT NOT NULL, tax_shipping INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency)
  ) STRICT`,
    `CREATE TABLE commerce_shipping (
    market TEXT NOT NULL, currency TEXT NOT NULL, id TEXT NOT NULL,
    kind TEXT NOT NULL, label TEXT NOT NULL, amount INTEGER NOT NULL, free_above INTEGER,
    active INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency,id)
  ) STRICT`,
    `CREATE TABLE commerce_discounts (
    market TEXT NOT NULL, currency TEXT NOT NULL, code TEXT NOT NULL, label TEXT NOT NULL,
    minimum_subtotal INTEGER NOT NULL, benefit TEXT NOT NULL, starts_at INTEGER, ends_at INTEGER,
    active INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency,code)
  ) STRICT`,
    `CREATE TABLE commerce_stock (
    variant_id TEXT PRIMARY KEY REFERENCES commerce_variants(id),
    on_hand INTEGER NOT NULL DEFAULT 0 CHECK (on_hand BETWEEN 0 AND 9007199254740991),
    held INTEGER NOT NULL DEFAULT 0 CHECK (held BETWEEN 0 AND on_hand),
    revision TEXT NOT NULL
  ) STRICT`,
    `CREATE TABLE commerce_stock_changes (
    variant_id TEXT NOT NULL REFERENCES commerce_stock(variant_id),
    revision TEXT NOT NULL, kind TEXT NOT NULL, reason TEXT, quote_id TEXT,
    delta INTEGER NOT NULL, held_delta INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(revision,variant_id)
  ) STRICT`,
    `CREATE INDEX commerce_stock_history ON commerce_stock_changes(variant_id)`,
    `CREATE INDEX commerce_stock_returns ON commerce_stock_changes(quote_id,variant_id,kind)`,
    `CREATE TABLE commerce_gift_cards (
    id TEXT PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL, currency TEXT NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND 9007199254740991),
    held INTEGER NOT NULL DEFAULT 0 CHECK (held BETWEEN 0 AND balance),
    active INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, revision TEXT NOT NULL
  ) STRICT`,
    `CREATE TABLE commerce_gift_changes (
    gift_card_id TEXT NOT NULL REFERENCES commerce_gift_cards(id),
    revision TEXT NOT NULL, kind TEXT NOT NULL, reason TEXT, quote_id TEXT,
    delta INTEGER NOT NULL, held_delta INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(revision,gift_card_id)
  ) STRICT`,
    `CREATE INDEX commerce_gift_history ON commerce_gift_changes(gift_card_id)`,
    `CREATE INDEX commerce_gift_refunds ON commerce_gift_changes(quote_id,kind)`,
    `CREATE TABLE commerce_carts (
    buyer TEXT NOT NULL, id TEXT NOT NULL, revision TEXT NOT NULL,
    details TEXT NOT NULL, gift_hash TEXT, saved_at INTEGER NOT NULL,
    PRIMARY KEY(buyer,id)
  ) STRICT`,
    `CREATE TABLE commerce_quotes (
    id TEXT PRIMARY KEY, buyer TEXT NOT NULL, cart_id TEXT NOT NULL, idempotency_key TEXT,
    customer_id TEXT, terms TEXT NOT NULL, gift_card_id TEXT REFERENCES commerce_gift_cards(id),
    FOREIGN KEY(buyer,cart_id) REFERENCES commerce_carts(buyer,id),
    UNIQUE(buyer,idempotency_key)
  ) STRICT`,
    `CREATE INDEX commerce_cart_quotes ON commerce_quotes(buyer,cart_id)`,
    `CREATE TABLE commerce_purchases (
    quote_id TEXT PRIMARY KEY REFERENCES commerce_quotes(id),
    buyer TEXT NOT NULL, cart_id TEXT NOT NULL, revision TEXT NOT NULL, checkout_id TEXT UNIQUE,
    state TEXT NOT NULL CHECK(state IN ('held','paid','released')), transition TEXT UNIQUE NOT NULL,
    FOREIGN KEY(buyer,cart_id) REFERENCES commerce_carts(buyer,id),
    UNIQUE(buyer,cart_id,revision),
    CHECK ((state='paid')=(checkout_id IS NOT NULL))
  ) STRICT`,
  ],
] as const;
