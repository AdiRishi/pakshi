import type { Migrations } from "@repo/module/runtime";

import { stockTables } from "./stock/tables.ts";

export const migrations: Migrations = [
  [
    // Stock can go negative when orders exceed the units on hand.
    `CREATE TABLE shop_variants (
      id TEXT PRIMARY KEY, product TEXT NOT NULL, on_sale INTEGER NOT NULL DEFAULT 0,
      stock INTEGER DEFAULT 0, counted INTEGER NOT NULL DEFAULT 0,
      component_revision INTEGER NOT NULL DEFAULT 0,
      barcode TEXT, grams REAL, hs_code TEXT, tax_class TEXT, options TEXT,
      title TEXT, place INTEGER, found_by TEXT,
      low_at INTEGER, low_since INTEGER, low_told INTEGER NOT NULL DEFAULT 0) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_variants_product ON shop_variants (product)`,
    `CREATE INDEX shop_variants_title ON shop_variants (title COLLATE NOCASE, product, place, id)
      WHERE on_sale = 1`,
    `CREATE INDEX shop_variants_low ON shop_variants (counted, stock, id)
      WHERE on_sale = 1 AND stock IS NOT NULL`,
    `CREATE INDEX shop_variants_running_out ON shop_variants
      (counted, stock, title COLLATE NOCASE, product, place, id)
      WHERE on_sale = 1 AND stock IS NOT NULL AND (counted = 0 OR low_since IS NOT NULL)`,
    `CREATE INDEX shop_stock_warnings ON shop_variants (low_since, id)
      WHERE low_since IS NOT NULL AND low_told = 0`,
    `CREATE TABLE shop_markets (
      id TEXT PRIMARY KEY CHECK (id <> 'default'), name TEXT NOT NULL,
      currency TEXT NOT NULL, countries TEXT NOT NULL CHECK (json_array_length(countries) > 0),
      closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0,1)),
      revision INTEGER NOT NULL CHECK (revision > 0)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_prices (
      variant TEXT NOT NULL REFERENCES shop_variants(id), market TEXT NOT NULL DEFAULT 'default',
      currency TEXT NOT NULL,
      price INTEGER CHECK (price >= 0), recommended INTEGER CHECK (recommended >= 0),
      is_staffs INTEGER NOT NULL,
      PRIMARY KEY (variant, market, currency)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE shop_price_lists (
      id TEXT PRIMARY KEY, market TEXT NOT NULL, currency TEXT NOT NULL, name TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0), group_id TEXT, starts INTEGER, ends INTEGER,
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
      CHECK (starts IS NULL OR ends IS NULL OR starts < ends)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_lists_market ON shop_price_lists (market, currency) WHERE archived = 0`,
    `CREATE TABLE shop_list_prices (
      list_id TEXT NOT NULL REFERENCES shop_price_lists(id),
      variant TEXT NOT NULL REFERENCES shop_variants(id),
      price INTEGER NOT NULL CHECK (price >= 0), PRIMARY KEY (list_id, variant)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_lists_variant ON shop_list_prices (variant)`,

    `CREATE TABLE shop_import_drafts (
      collection TEXT NOT NULL, entry TEXT NOT NULL, revision TEXT NOT NULL,
      PRIMARY KEY (collection, entry)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_import_stock (
      variant TEXT PRIMARY KEY, units INTEGER) STRICT, WITHOUT ROWID`,

    `CREATE TABLE shop_terms (
      language TEXT NOT NULL, term TEXT NOT NULL, place INTEGER NOT NULL,
      product TEXT NOT NULL,
      PRIMARY KEY (language, term, place, product)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_terms_product ON shop_terms (product, language, term)`,
    // An earlier indexing job must not clear a later change to the same product.
    `CREATE TABLE shop_changed (
      number INTEGER PRIMARY KEY AUTOINCREMENT, product TEXT NOT NULL UNIQUE) STRICT`,
    `CREATE TABLE shop_terms_made_for (what TEXT NOT NULL) STRICT`,

    ...stockTables,
    `CREATE TABLE shop_stock_moves (
      id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL REFERENCES shop_items(id), units INTEGER NOT NULL,
      free INTEGER, reason TEXT NOT NULL, order_id TEXT, note TEXT, once TEXT REFERENCES shop_stock_actions(once),
      location TEXT REFERENCES shop_locations(id), source TEXT,
      at INTEGER NOT NULL, by TEXT) STRICT`,
    `CREATE INDEX shop_stock_moves_item ON shop_stock_moves (item, id)`,
    `CREATE UNIQUE INDEX shop_stock_moves_once ON shop_stock_moves (once, item)
      WHERE once IS NOT NULL`,
    `CREATE TABLE shop_stock_settings (low_at INTEGER NOT NULL, told_day TEXT) STRICT`,
    `INSERT INTO shop_stock_settings (low_at) VALUES (4)`,
    `CREATE TABLE shop_expected (
      id TEXT PRIMARY KEY, item TEXT NOT NULL REFERENCES shop_items(id), ordered INTEGER NOT NULL CHECK(ordered>0),
      partial INTEGER NOT NULL DEFAULT 0 CHECK(partial>=0 AND partial<ordered),
      units INTEGER AS (ordered-partial), day TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT 'main' REFERENCES shop_locations(id), sells INTEGER NOT NULL, note TEXT, received INTEGER) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_expected_item ON shop_expected (item, day, id) WHERE received IS NULL`,
    `CREATE INDEX shop_expected_day ON shop_expected (day) WHERE received IS NULL`,

    `CREATE TABLE shop_zones (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, countries TEXT NOT NULL,
      regions TEXT NOT NULL, postcodes TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_deliveries (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, help TEXT NOT NULL, goes_to TEXT NOT NULL,
      not_to TEXT NOT NULL, collects INTEGER NOT NULL, market TEXT NOT NULL, currency TEXT NOT NULL,
      location TEXT REFERENCES shop_locations(id), carrier TEXT, priced_by TEXT NOT NULL, steps TEXT NOT NULL, grams_without INTEGER NOT NULL,
      free_from INTEGER, not_for TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_deposits (
      id INTEGER PRIMARY KEY CHECK(id = 1), rate INTEGER CHECK(rate BETWEEN 1 AND 9999)) STRICT`,
    `INSERT INTO shop_deposits (id) VALUES (1)`,
    `CREATE TABLE shop_ways (
      way TEXT NOT NULL, currency TEXT NOT NULL, is_on INTEGER NOT NULL, fee INTEGER NOT NULL,
      most INTEGER, unit INTEGER NOT NULL, deliveries TEXT,
      PRIMARY KEY (way, currency)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE shop_codes (
      id TEXT PRIMARY KEY, code TEXT NOT NULL, market TEXT NOT NULL DEFAULT 'default', currency TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
      group_id TEXT, combine_lists INTEGER NOT NULL DEFAULT 0 CHECK (combine_lists IN (0,1)),
      revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
      percent INTEGER CHECK (percent BETWEEN 1 AND 100), amount INTEGER CHECK (amount >= 0),
      least INTEGER NOT NULL, starts INTEGER, ends INTEGER, most INTEGER,
      created_at INTEGER NOT NULL,
      CHECK (starts IS NULL OR ends IS NULL OR starts < ends),
      CHECK ((percent IS NULL) <> (amount IS NULL))) STRICT, WITHOUT ROWID`,
    `CREATE UNIQUE INDEX shop_live_codes ON shop_codes (market, currency, code) WHERE archived = 0`,
    `CREATE INDEX shop_codes_newest ON shop_codes (created_at, id) WHERE archived = 0`,
    `CREATE TABLE shop_tax_rates (
      id TEXT PRIMARY KEY, starts_on TEXT NOT NULL, parts TEXT NOT NULL,
      country TEXT NOT NULL, region TEXT NOT NULL, kind TEXT NOT NULL, cheaper TEXT,
      UNIQUE (country, region, kind, starts_on)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE shop_carts (
      owner TEXT PRIMARY KEY, market TEXT REFERENCES shop_markets(id), code TEXT, order_id TEXT, updated_at INTEGER NOT NULL)
      STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_carts_updated ON shop_carts (updated_at)`,
    `CREATE INDEX shop_carts_order ON shop_carts (order_id) WHERE order_id IS NOT NULL`,
    `CREATE TABLE shop_cart_lines (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, product TEXT NOT NULL, variant TEXT NOT NULL,
      note TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
      title TEXT NOT NULL, options TEXT NOT NULL, price INTEGER NOT NULL, currency TEXT NOT NULL, added_at INTEGER NOT NULL,
      UNIQUE (owner, variant, note)) STRICT, WITHOUT ROWID`,

    // A guest can enter someone else's email, so person_id cannot authorize order history.
    `CREATE TABLE shop_orders (
      id TEXT PRIMARY KEY, secret TEXT NOT NULL UNIQUE, link TEXT UNIQUE, number INTEGER UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('draft', 'placed', 'cancelled')),
      account_id TEXT, guest TEXT, language TEXT NOT NULL,
      follows_browser INTEGER NOT NULL DEFAULT 0,
      return_to TEXT NOT NULL, came_from TEXT NOT NULL,
      email TEXT, name TEXT, phone TEXT, recipient TEXT, address TEXT, country TEXT, draft_billing TEXT,
      delivery_id TEXT, collects INTEGER NOT NULL DEFAULT 0, delivery_location TEXT, delivery_help TEXT, postage TEXT,
      staff_draft INTEGER NOT NULL DEFAULT 0, draft_deposit INTEGER CHECK (draft_deposit > 0),
      draft_confirmation TEXT, draft_previous TEXT,
      quote_id TEXT, quoted_at INTEGER, promotion_discount INTEGER NOT NULL DEFAULT 0 CHECK (promotion_discount >= 0),
      market TEXT NOT NULL DEFAULT 'default', currency TEXT NOT NULL, code TEXT, promotion_id TEXT REFERENCES shop_codes(id),
      fulfilment_state TEXT NOT NULL DEFAULT 'unsent',
      deposit INTEGER CHECK(deposit > 0),
      payment_id TEXT, held_until INTEGER, pay_until INTEGER, told_at INTEGER,
      updated_at INTEGER NOT NULL, placed_at INTEGER, paid_at INTEGER, cancelled_at INTEGER, cancellation_approval TEXT,
      person_id TEXT, issuer_id TEXT, tax_terms TEXT,
      pay_by TEXT NOT NULL DEFAULT 'online', cash_unit INTEGER NOT NULL DEFAULT 1,
      released_at INTEGER, paid_once INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 0) STRICT`,
    // Recounting parcels writes fulfilment_state even if one parcel changed and the order stayed sent.
    `CREATE TRIGGER shop_orders_revision AFTER UPDATE OF status, fulfilment_state, name, email,
      address, phone, person_id, account_id, payment_id, paid_at, released_at ON shop_orders
      BEGIN UPDATE shop_orders SET revision = revision + 1 WHERE id = NEW.id; END`,
    `CREATE INDEX shop_redemptions ON shop_orders (promotion_id) WHERE status = 'placed'`,
    `CREATE INDEX shop_orders_newest ON shop_orders (paid_at, id) WHERE paid_at IS NOT NULL`,
    `CREATE INDEX shop_orders_state ON shop_orders (status, fulfilment_state, paid_at, id)`,
    `CREATE INDEX shop_orders_account ON shop_orders (account_id, placed_at)
      WHERE account_id IS NOT NULL`,
    `CREATE INDEX shop_orders_guest ON shop_orders (guest) WHERE guest IS NOT NULL`,
    `CREATE INDEX shop_orders_unpaid ON shop_orders (status, updated_at) WHERE paid_at IS NULL`,
    `CREATE INDEX shop_orders_latest ON shop_orders (coalesce(placed_at, updated_at), id)`,
    `CREATE INDEX shop_orders_waiting ON shop_orders (coalesce(placed_at, updated_at), id)
      WHERE fulfilment_state IN ('unsent', 'packed', 'part_sent')`,
    `CREATE INDEX shop_orders_person ON shop_orders (person_id, placed_at)
      WHERE person_id IS NOT NULL`,
    `CREATE TABLE shop_order_lines (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, position INTEGER NOT NULL,
      kind TEXT NOT NULL, product TEXT, variant TEXT,
      title TEXT NOT NULL, options TEXT NOT NULL,
      sku TEXT, note TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
      quoted_waiting INTEGER NOT NULL DEFAULT 0 CHECK (quoted_waiting BETWEEN 0 AND quantity),
      quoted_comes_on TEXT,
      list_id TEXT REFERENCES shop_price_lists(id),
      price INTEGER NOT NULL, amount INTEGER NOT NULL, discount INTEGER NOT NULL,
      value INTEGER NOT NULL CHECK (value >= 0), taxes TEXT NOT NULL,
      exchange_value INTEGER CHECK (exchange_value >= 0),
      unbilled_value INTEGER NOT NULL CHECK (unbilled_value >= 0), unbilled_taxes TEXT NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0, returned INTEGER NOT NULL DEFAULT 0,
      to_send INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0,
      stranded INTEGER NOT NULL DEFAULT 0, hs_code TEXT, no_tax TEXT, tax_class TEXT, tax_rate TEXT,
      sent_value INTEGER NOT NULL DEFAULT 0, sent_taxes TEXT NOT NULL DEFAULT '[]',
      on_slip INTEGER,
      CHECK (cancelled + returned <= quantity)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_order_lines_order ON shop_order_lines (order_id, position)`,
    `CREATE INDEX shop_order_lines_to_send ON shop_order_lines (variant, to_send) WHERE to_send > 0`,
    `CREATE TABLE shop_order_sales (
      order_id TEXT PRIMARY KEY REFERENCES shop_orders(id) ON DELETE CASCADE,
      quote_id TEXT NOT NULL, quoted_at INTEGER NOT NULL, market TEXT NOT NULL, currency TEXT NOT NULL,
      promotion_id TEXT, code TEXT, promotion_discount INTEGER NOT NULL,
      delivery_id TEXT, issuer_id TEXT, tax_terms TEXT NOT NULL, billing TEXT, lines TEXT NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_order_revisions (
      order_id TEXT NOT NULL REFERENCES shop_orders(id), number INTEGER NOT NULL CHECK (number >= 2),
      change TEXT NOT NULL, PRIMARY KEY (order_id, number)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_order_allocations (
      id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, payment TEXT NOT NULL, line TEXT REFERENCES shop_order_lines(id),
      amount INTEGER NOT NULL CHECK (amount > 0)) STRICT`,
    `CREATE UNIQUE INDEX shop_order_tenders ON shop_order_allocations
      (order_id, payment, revision, coalesce(line,''))`,
    `CREATE INDEX shop_allocations_line ON shop_order_allocations (line, payment)`,
    `CREATE TABLE shop_holds (
      order_id TEXT NOT NULL, kind TEXT NOT NULL,
      key TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      PRIMARY KEY (order_id, kind, key)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_holds_key ON shop_holds (kind, key)`,

    // After a restore, skip ahead to avoid reusing numbers buyers have already seen.
    `CREATE TABLE shop_last_number (number INTEGER NOT NULL, restores INTEGER NOT NULL) STRICT`,
    `INSERT INTO shop_last_number (number, restores) VALUES (1000, 0)`,
    `CREATE TABLE shop_order_terms (
      term TEXT NOT NULL, order_id TEXT NOT NULL,
      PRIMARY KEY (term, order_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_order_terms_order ON shop_order_terms (order_id)`,

    `CREATE TABLE shop_parcels (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, state TEXT NOT NULL,
      tracking_url TEXT, packed_at INTEGER, sent_at INTEGER, sent_revision INTEGER, tracking TEXT,
      number INTEGER NOT NULL DEFAULT 1, told_at INTEGER, once TEXT,
      buyer_name TEXT, recipient TEXT, address TEXT, courier TEXT, tracking_history TEXT NOT NULL DEFAULT '[]',
      decided TEXT, reported_at INTEGER, looked_at INTEGER, arrived_at INTEGER, late_delivery_at INTEGER,
      collect INTEGER, cash_payment TEXT, late_cash INTEGER NOT NULL DEFAULT 0,
      UNIQUE(order_id, number), UNIQUE(order_id, once)) STRICT, WITHOUT ROWID`,
    // Tracking corrections and cash receipts can change a parcel without a recount.
    `CREATE TRIGGER shop_parcels_revision AFTER UPDATE OF tracking, tracking_url, cash_payment, arrived_at
      ON shop_parcels BEGIN UPDATE shop_orders SET revision = revision + 1 WHERE id = NEW.order_id; END`,
    `CREATE INDEX shop_parcels_waiting ON shop_parcels (reported_at, id, order_id)
      WHERE arrived_at IS NOT NULL OR (state IN ('back', 'lost') AND decided IS NULL)
        OR (state = 'back' AND looked_at IS NULL)`,
    `CREATE TABLE shop_parcel_reports (
      event TEXT NOT NULL UNIQUE, parcel_id TEXT NOT NULL REFERENCES shop_parcels(id) ON DELETE CASCADE,
      state TEXT NOT NULL, at INTEGER NOT NULL, received_at INTEGER NOT NULL,
      inspection TEXT, applied INTEGER NOT NULL CHECK (applied IN (0,1))) STRICT`,
    `CREATE INDEX shop_parcel_reports_parcel ON shop_parcel_reports (parcel_id)`,
    `CREATE TABLE shop_parcel_lines (
      parcel_id TEXT NOT NULL, line_id TEXT NOT NULL, units INTEGER NOT NULL CHECK (units > 0),
      assigned INTEGER NOT NULL DEFAULT 0 CHECK (assigned BETWEEN 0 AND units),
      unfit INTEGER NOT NULL DEFAULT 0, recovered INTEGER NOT NULL DEFAULT 0 CHECK (recovered BETWEEN 0 AND units),
      coverage TEXT NOT NULL, value INTEGER NOT NULL, taxes TEXT NOT NULL,
      PRIMARY KEY (parcel_id, line_id)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_returns (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
      things TEXT NOT NULL, amount INTEGER, at INTEGER NOT NULL, by TEXT,
      origin TEXT NOT NULL CHECK (origin IN ('buyer','carrier','shelf')), parcel INTEGER,
      revision INTEGER, resolution TEXT CHECK (resolution IN ('exchange','refund','cancelled'))) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_returns_order ON shop_returns (order_id, at)`,
    `CREATE TABLE shop_return_pieces (
      id INTEGER PRIMARY KEY, inspection TEXT NOT NULL REFERENCES shop_returns(id) ON DELETE CASCADE,
      parcel_id TEXT REFERENCES shop_parcels(id), line TEXT NOT NULL REFERENCES shop_order_lines(id),
      units INTEGER NOT NULL CHECK (units > 0), restocked INTEGER NOT NULL CHECK (restocked BETWEEN 0 AND units),
      coverage TEXT NOT NULL, value INTEGER NOT NULL, taxes TEXT NOT NULL) STRICT`,
    `CREATE INDEX shop_pieces_inspection ON shop_return_pieces (inspection)`,
    `CREATE INDEX shop_pieces_parcel ON shop_return_pieces (parcel_id, line)`,
    `CREATE TABLE shop_claims (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES shop_orders(id),
      request TEXT NOT NULL, at INTEGER NOT NULL, by TEXT,
      parcel_id TEXT REFERENCES shop_parcels(id), reason TEXT,
      inspection TEXT UNIQUE REFERENCES shop_returns(id), replacement TEXT UNIQUE REFERENCES shop_orders(id),
      difference INTEGER,
      CHECK ((parcel_id IS NOT NULL AND reason IS NOT NULL AND inspection IS NULL
          AND replacement IS NULL AND difference IS NULL)
        OR (parcel_id IS NULL AND reason IS NULL AND inspection IS NOT NULL
          AND replacement IS NOT NULL AND difference IS NOT NULL))) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_claims_order ON shop_claims (order_id, at)`,

    `CREATE TABLE shop_refunds (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES shop_orders(id),
      inspection TEXT UNIQUE REFERENCES shop_returns(id), intent TEXT NOT NULL,
      approval TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, lines TEXT NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_refund_parts (
      request TEXT PRIMARY KEY, refund TEXT NOT NULL REFERENCES shop_refunds(id),
      position INTEGER NOT NULL, UNIQUE(refund, position)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_funding_uses (
      id INTEGER PRIMARY KEY, inherited INTEGER REFERENCES shop_funding_uses(id),
      allocation INTEGER NOT NULL REFERENCES shop_order_allocations(id),
      piece INTEGER REFERENCES shop_return_pieces(id), amount INTEGER NOT NULL CHECK (amount > 0),
      invoice_line TEXT, request TEXT REFERENCES shop_refund_parts(request),
      destination TEXT REFERENCES shop_order_lines(id), credit TEXT,
      CHECK ((request IS NOT NULL AND destination IS NULL) OR
        (request IS NULL AND destination IS NOT NULL AND piece IS NOT NULL))) STRICT`,
    `CREATE INDEX shop_uses_allocation ON shop_funding_uses (allocation)`,
    `CREATE INDEX shop_uses_inherited ON shop_funding_uses (inherited) WHERE inherited IS NOT NULL`,
    `CREATE INDEX shop_uses_request ON shop_funding_uses (request) WHERE request IS NOT NULL`,
    `CREATE INDEX shop_uses_destination ON shop_funding_uses (destination) WHERE destination IS NOT NULL`,
    `CREATE TABLE shop_refund_credits (
      refund TEXT NOT NULL REFERENCES shop_refunds(id), position INTEGER NOT NULL,
      once TEXT UNIQUE NOT NULL, amount INTEGER NOT NULL, tax INTEGER NOT NULL,
      document TEXT UNIQUE, number TEXT, PRIMARY KEY (refund, position)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_refunds_order ON shop_refunds (order_id, at)`,

    `CREATE TABLE shop_sender (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      sender TEXT NOT NULL, boxes TEXT NOT NULL) STRICT`,
    `CREATE TABLE shop_bookings (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, courier TEXT NOT NULL,
      state TEXT NOT NULL, offers TEXT NOT NULL, offer TEXT, service TEXT,
      price INTEGER, currency TEXT,
      reference TEXT, tracking TEXT, tracking_url TEXT, because TEXT, said TEXT,
      parcel INTEGER, items TEXT, delivery_id TEXT,
      address TEXT NOT NULL, box TEXT NOT NULL, at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_bookings_order ON shop_bookings (order_id, at)`,
    `CREATE INDEX shop_bookings_service ON shop_bookings (delivery_id, at) WHERE state = 'booked'`,
    `CREATE INDEX shop_bookings_latest ON shop_bookings (at)`,
    `CREATE INDEX shop_bookings_open ON shop_bookings (state, at) WHERE state IN ('offered', 'asked')`,
  ],
  [
    `CREATE TABLE shop_tax_providers (
      country TEXT PRIMARY KEY, provider TEXT NOT NULL) STRICT, WITHOUT ROWID`,
  ],
  [
    `CREATE TABLE shop_tax_recordings (
      operation TEXT PRIMARY KEY, order_id TEXT NOT NULL, calculation TEXT NOT NULL,
      provider TEXT NOT NULL, original TEXT REFERENCES shop_tax_recordings(operation),
      details TEXT NOT NULL, created_at INTEGER NOT NULL, retry_at INTEGER, reference TEXT) STRICT`,
    `CREATE INDEX shop_tax_recordings_order ON shop_tax_recordings (order_id, calculation)`,
    `CREATE INDEX shop_tax_recordings_open ON shop_tax_recordings (provider) WHERE reference IS NULL`,
    `CREATE TABLE shop_tax_invoices (
      order_id TEXT NOT NULL, number TEXT NOT NULL, sale TEXT NOT NULL REFERENCES shop_tax_recordings(operation),
      PRIMARY KEY (order_id, number)) STRICT, WITHOUT ROWID`,
  ],
  [
    `ALTER TABLE shop_last_number ADD COLUMN series TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE shop_orders ADD COLUMN issued_number TEXT`,
    // Older Runtimes only wrote the numeric sequence.
    `CREATE UNIQUE INDEX shop_order_reference ON shop_orders (coalesce(issued_number, CAST(number AS TEXT)))`,
    `CREATE VIEW shop_order_details AS
      SELECT *, coalesce(issued_number, CAST(number AS TEXT)) AS reference FROM shop_orders`,
  ],
  [
    `CREATE TABLE shop_order_edits (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES shop_orders(id), revision INTEGER NOT NULL,
      at INTEGER NOT NULL, until INTEGER NOT NULL, by TEXT, reviewed TEXT NOT NULL,
      terms TEXT NOT NULL, snapshot TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','declined','withdrawn','accepted','expired','stale')),
      decided_at INTEGER, decided_by TEXT, buyer INTEGER NOT NULL DEFAULT 0) STRICT`,
    `CREATE INDEX shop_edits_history ON shop_order_edits(order_id,at)`,
    `CREATE UNIQUE INDEX shop_pending_edit ON shop_order_edits(order_id) WHERE status='pending'`,
    `CREATE TRIGGER shop_edits_stale AFTER UPDATE OF revision ON shop_orders
      BEGIN UPDATE shop_order_edits SET status = CASE WHEN until <= NEW.updated_at THEN 'expired' ELSE 'stale' END,
        decided_at = min(until,max(at,NEW.updated_at))
        WHERE order_id=NEW.id AND status='pending' AND revision<>NEW.revision; END`,
    `CREATE TRIGGER shop_edits_release AFTER UPDATE OF status ON shop_order_edits
      WHEN OLD.status='pending' AND NEW.status<>'pending'
      BEGIN UPDATE shop_reservations SET released = NEW.decided_at WHERE id=NEW.id; END`,
  ],
  [
    `CREATE TABLE shop_return_requests (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES shop_orders(id), parcel INTEGER NOT NULL,
      once TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('buyer','staff')), at INTEGER NOT NULL,
      things TEXT NOT NULL, reason TEXT NOT NULL, shipping TEXT NOT NULL,
      deduction INTEGER NOT NULL CHECK(deduction >= 0),
      state TEXT NOT NULL CHECK(state IN ('pending','approved','declined','received')),
      message TEXT NOT NULL, UNIQUE(order_id,source,once)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_requests_open ON shop_return_requests(order_id,parcel)
      WHERE state IN ('pending','approved')`,
    `ALTER TABLE shop_returns ADD COLUMN request TEXT REFERENCES shop_return_requests(id)`,
    `ALTER TABLE shop_returns ADD COLUMN location TEXT REFERENCES shop_locations(id)`,
    `CREATE INDEX shop_requested_inspections ON shop_returns(request) WHERE request IS NOT NULL`,
    `ALTER TABLE shop_refunds ADD COLUMN shipping_deduction INTEGER NOT NULL DEFAULT 0`,
  ],
];
