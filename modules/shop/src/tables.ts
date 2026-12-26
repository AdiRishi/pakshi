import type { Migrations } from "@repo/module/runtime";

/** Amounts are whole smallest units of the shop's currency. Times are milliseconds since 1970. */
export const migrations: Migrations = [
  [
    /* Each variant that was ever published or counted. "stock" is how many can be sold, and empty
       for something that nobody counts. Until staff have said one of the two, "counted" is 0. */
    `CREATE TABLE shop_variants (
      id TEXT PRIMARY KEY, product TEXT NOT NULL, on_sale INTEGER NOT NULL DEFAULT 0,
      stock INTEGER DEFAULT 0 CHECK (stock >= 0), counted INTEGER NOT NULL DEFAULT 0)
      STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_variants_product ON shop_variants (product)`,
    `CREATE INDEX shop_variants_low ON shop_variants (counted, stock, id)
      WHERE on_sale = 1 AND stock IS NOT NULL`,
    /* What is kept for people who are paying. It is still in the stock. Whoever has it since an
       earlier time comes first, if staff find out that there is less than they thought. */
    `CREATE TABLE shop_held (
      variant TEXT NOT NULL, order_id TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
      since INTEGER NOT NULL, until INTEGER NOT NULL,
      PRIMARY KEY (variant, order_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_held_order ON shop_held (order_id)`,
    `CREATE INDEX shop_held_until ON shop_held (until)`,
    `CREATE TABLE shop_stock_changes (
      once TEXT NOT NULL, variant TEXT NOT NULL, from_stock INTEGER, to_stock INTEGER,
      at INTEGER NOT NULL, by TEXT, PRIMARY KEY (variant, once)) STRICT, WITHOUT ROWID`,

    /* What a product is found by: the words of its short texts, and the IDs of its categories. */
    `CREATE TABLE shop_terms (
      language TEXT NOT NULL, term TEXT NOT NULL, published_at INTEGER NOT NULL,
      product TEXT NOT NULL,
      PRIMARY KEY (language, term, published_at, product)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_terms_product ON shop_terms (product, language, term)`,
    /* The products that changed since their terms were written. One that changes again gets a higher
       number, so whoever finishes the change before doesn't cross it off. */
    `CREATE TABLE shop_changed (
      number INTEGER PRIMARY KEY AUTOINCREMENT, product TEXT NOT NULL UNIQUE) STRICT`,
    /* Which texts the terms were last written from. */
    `CREATE TABLE shop_terms_made_for (what TEXT NOT NULL) STRICT`,

    /* "owner" is the ID of an account, or else of a guest. "order_id" is the order that is being
       made of it. */
    `CREATE TABLE shop_carts (
      owner TEXT PRIMARY KEY, code TEXT, order_id TEXT, updated_at INTEGER NOT NULL)
      STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_carts_updated ON shop_carts (updated_at)`,
    /* "title", "options" and "price" are as they were when the buyer last chose this. */
    `CREATE TABLE shop_cart_lines (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, product TEXT NOT NULL, variant TEXT NOT NULL,
      note TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
      title TEXT NOT NULL, options TEXT NOT NULL, price INTEGER NOT NULL, added_at INTEGER NOT NULL,
      UNIQUE (owner, variant, note)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE shop_deliveries (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, help TEXT NOT NULL, countries TEXT NOT NULL,
      collects INTEGER NOT NULL, currency TEXT NOT NULL,
      price INTEGER NOT NULL CHECK (price >= 0), free_from INTEGER) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_codes (
      code TEXT PRIMARY KEY, currency TEXT NOT NULL, percent INTEGER, amount INTEGER,
      least INTEGER NOT NULL, starts INTEGER, ends INTEGER, most INTEGER,
      used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      CHECK ((percent IS NULL) <> (amount IS NULL))) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_codes_newest ON shop_codes (created_at)`,

    /* "open" while the buyer decides, and "closed" if they never paid. The site and staff see the
       others, except for "processing", where the bank takes its time. Until "pays_until" the buyer
       can pay the price that they saw, so they also have the code until then. A paid order with
       "ready_at" is packed, and waits for the buyer to come. "told_at" is when the buyer last got an
       email that it was sent or is ready, also if staff took that back since. */
    `CREATE TABLE shop_orders (
      id TEXT PRIMARY KEY, secret TEXT NOT NULL UNIQUE, number INTEGER UNIQUE,
      state TEXT NOT NULL CHECK (state IN ('open', 'processing', 'paid', 'sent', 'collected',
        'cancelled', 'closed')),
      account_id TEXT, guest TEXT, language TEXT NOT NULL,
      follows_browser INTEGER NOT NULL DEFAULT 0,
      return_to TEXT NOT NULL, came_from TEXT NOT NULL,
      email TEXT, name TEXT, phone TEXT, address TEXT, country TEXT,
      delivery_id TEXT, delivery_name TEXT, collects INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL, subtotal INTEGER NOT NULL DEFAULT 0, code TEXT,
      discount INTEGER NOT NULL DEFAULT 0, delivery INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0, tax INTEGER,
      payment_id TEXT, pays_until INTEGER, tracking_url TEXT, told_at INTEGER,
      updated_at INTEGER NOT NULL, paid_at INTEGER, ready_at INTEGER, sent_at INTEGER,
      cancelled_at INTEGER) STRICT`,
    `CREATE INDEX shop_orders_newest ON shop_orders (paid_at, id) WHERE paid_at IS NOT NULL`,
    `CREATE INDEX shop_orders_state ON shop_orders (state, paid_at, id)`,
    `CREATE INDEX shop_orders_to_pack ON shop_orders (paid_at, id)
      WHERE state = 'paid' AND ready_at IS NULL`,
    `CREATE INDEX shop_orders_account ON shop_orders (account_id, paid_at)
      WHERE account_id IS NOT NULL`,
    `CREATE INDEX shop_orders_guest ON shop_orders (guest) WHERE guest IS NOT NULL`,
    `CREATE INDEX shop_orders_unpaid ON shop_orders (updated_at) WHERE paid_at IS NULL`,
    `CREATE INDEX shop_orders_code ON shop_orders (code) WHERE state IN ('open', 'processing')`,
    /* "to_send" is how many wait to be sent, so that the stock can say it without all orders. */
    `CREATE TABLE shop_order_lines (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, position INTEGER NOT NULL,
      product TEXT NOT NULL, variant TEXT NOT NULL, title TEXT NOT NULL, options TEXT NOT NULL,
      sku TEXT, note TEXT NOT NULL, quantity INTEGER NOT NULL, price INTEGER NOT NULL,
      total INTEGER NOT NULL, returned INTEGER NOT NULL DEFAULT 0,
      to_send INTEGER NOT NULL DEFAULT 0) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_order_lines_order ON shop_order_lines (order_id, position)`,
    `CREATE INDEX shop_order_lines_to_send ON shop_order_lines (variant, to_send) WHERE to_send > 0`,
    /* The last number of an order. It never goes back, also when unpaid orders are deleted. A backup
       that was put back jumps ahead, because buyers may have the numbers that came after it. */
    `CREATE TABLE shop_last_number (number INTEGER NOT NULL, restores INTEGER NOT NULL) STRICT`,
    `INSERT INTO shop_last_number VALUES (1000, 0)`,
    /* What staff find an order by: its number, and the words of the buyer's name and address. */
    `CREATE TABLE shop_order_terms (
      term TEXT NOT NULL, order_id TEXT NOT NULL,
      PRIMARY KEY (term, order_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_order_terms_order ON shop_order_terms (order_id)`,
    `CREATE TABLE shop_returns (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, things TEXT NOT NULL, amount INTEGER,
      at INTEGER NOT NULL, by TEXT) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_returns_order ON shop_returns (order_id, at)`,
  ],
];
