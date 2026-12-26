import type { Migrations } from "@repo/module/runtime";

/** Amounts are whole smallest units of the shop's currency. Times are milliseconds since 1970. */
export const migrations: Migrations = [
  [
    /* Each variant that was ever published or counted. "stock" is how many can be sold, and empty
       for something that nobody counts. Until staff have said one of the two, "counted" is 0. Below zero
       is how many buyers have paid for and aren't there. The others are as the product was last
       published. An empty "tax_class" is what most goods are. "options" and what follows it come a moment
       later: "title" is that of the product, "place" its own place in it, and
       "found_by" the words of both and of the SKU. */
    `CREATE TABLE shop_variants (
      id TEXT PRIMARY KEY, product TEXT NOT NULL, on_sale INTEGER NOT NULL DEFAULT 0,
      stock INTEGER DEFAULT 0, counted INTEGER NOT NULL DEFAULT 0, count_revision INTEGER NOT NULL DEFAULT 0,
      barcode TEXT, grams REAL, hs_code TEXT, tax_class TEXT, options TEXT,
      title TEXT, place INTEGER, found_by TEXT)
      STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_variants_product ON shop_variants (product)`,
    `CREATE INDEX shop_variants_title ON shop_variants (title COLLATE NOCASE, product, place, id)
      WHERE on_sale = 1`,
    `CREATE INDEX shop_variants_low ON shop_variants (counted, stock, id)
      WHERE on_sale = 1 AND stock IS NOT NULL`,
    `CREATE INDEX shop_variants_short ON shop_variants (id) WHERE stock < 0`,
    /* "units" changes the counted balance. While stock is unlimited, keep the actual quantity
       separately so that a retry can still be checked. */
    `CREATE TABLE shop_stock_moves (
      id INTEGER PRIMARY KEY AUTOINCREMENT, variant TEXT NOT NULL, units INTEGER NOT NULL,
      unlimited_units INTEGER, free INTEGER, reason TEXT NOT NULL, order_id TEXT, note TEXT, once TEXT,
      at INTEGER NOT NULL, by TEXT) STRICT`,
    `CREATE INDEX shop_stock_moves_variant ON shop_stock_moves (variant, id)`,
    `CREATE UNIQUE INDEX shop_stock_moves_once ON shop_stock_moves (once, variant)
      WHERE once IS NOT NULL`,

    /* What a product is found by: the words of its short texts, its tags, and the IDs of its categories
       and of those above them. "place" is when it was published, and the highest is first. One that staff put
       first in a category has a higher place there than any time. */
    `CREATE TABLE shop_terms (
      language TEXT NOT NULL, term TEXT NOT NULL, place INTEGER NOT NULL,
      product TEXT NOT NULL,
      PRIMARY KEY (language, term, place, product)) STRICT, WITHOUT ROWID`,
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
    `CREATE INDEX shop_carts_order ON shop_carts (order_id) WHERE order_id IS NOT NULL`,
    /* "title", "options" and "price" are as they were when the buyer last chose this. */
    `CREATE TABLE shop_cart_lines (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, product TEXT NOT NULL, variant TEXT NOT NULL,
      note TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
      title TEXT NOT NULL, options TEXT NOT NULL, price INTEGER NOT NULL, added_at INTEGER NOT NULL,
      UNIQUE (owner, variant, note)) STRICT, WITHOUT ROWID`,

    /* "goes_to" and "not_to" have countries, such as "GB", and IDs of zones. "priced_by" is "order",
       "weight" or "value", and each step has the price up to so many grams, or up to such an amount.
       "grams_without" is what a thing without a weight counts as, and "not_for" the tags of products
       that it doesn't take. */
    `CREATE TABLE shop_deliveries (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, help TEXT NOT NULL, goes_to TEXT NOT NULL,
      not_to TEXT NOT NULL, collects INTEGER NOT NULL, currency TEXT NOT NULL,
      priced_by TEXT NOT NULL, steps TEXT NOT NULL, grams_without INTEGER NOT NULL,
      free_from INTEGER, not_for TEXT NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_codes (
      code TEXT PRIMARY KEY, currency TEXT NOT NULL, percent INTEGER, amount INTEGER,
      least INTEGER NOT NULL, starts INTEGER, ends INTEGER, most INTEGER,
      used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      CHECK ((percent IS NULL) <> (amount IS NULL))) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_codes_newest ON shop_codes (created_at)`,

    /* The parts of a tax, and the day from which they count. Empty parts are no tax. */
    `CREATE TABLE shop_tax_rates (
      id TEXT PRIMARY KEY, starts_on TEXT NOT NULL, parts TEXT NOT NULL) STRICT, WITHOUT ROWID`,

    /* "draft" while the buyer decides and pays. It is placed once their money is there or on its way,
       and gets its number then. While "held_until" lasts, a draft keeps what is in "shop_holds".
       "paid_at" is when the money covered all of it. An order that waits for its money again has none,
       and "pay_until" says for how long. "fulfilment_state" is "unsent" or the state of its parcel, for
       the lists. "secret" opens the checkout, and "link" the page of the order for whoever has it. */
    `CREATE TABLE shop_orders (
      id TEXT PRIMARY KEY, secret TEXT NOT NULL UNIQUE, link TEXT UNIQUE, number INTEGER UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('draft', 'placed', 'cancelled')),
      account_id TEXT, guest TEXT, language TEXT NOT NULL,
      follows_browser INTEGER NOT NULL DEFAULT 0,
      return_to TEXT NOT NULL, came_from TEXT NOT NULL,
      email TEXT, name TEXT, phone TEXT, address TEXT, country TEXT,
      delivery_id TEXT, collects INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL, code TEXT, fulfilment_state TEXT NOT NULL DEFAULT 'unsent',
      payment_id TEXT, held_until INTEGER, pay_until INTEGER, told_at INTEGER,
      updated_at INTEGER NOT NULL, placed_at INTEGER, paid_at INTEGER, cancelled_at INTEGER) STRICT`,
    `CREATE INDEX shop_orders_newest ON shop_orders (paid_at, id) WHERE paid_at IS NOT NULL`,
    `CREATE INDEX shop_orders_state ON shop_orders (status, fulfilment_state, paid_at, id)`,
    `CREATE INDEX shop_orders_account ON shop_orders (account_id, placed_at)
      WHERE account_id IS NOT NULL`,
    `CREATE INDEX shop_orders_guest ON shop_orders (guest) WHERE guest IS NOT NULL`,
    `CREATE INDEX shop_orders_unpaid ON shop_orders (status, updated_at) WHERE paid_at IS NULL`,
    /* "kind" is "item" or "delivery". A line never changes: another price is another line. "amount" is its
       price before the code, "discount" what the code took off, and "value" the rest, with the taxes in
       it. "returned" pieces came back and "cancelled" ones never left. "unbilled" is what is left of the
       value and the taxes then. "to_send" is how many wait to be sent, so that the stock can say it
       without all orders. */
    `CREATE TABLE shop_order_lines (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, position INTEGER NOT NULL,
      kind TEXT NOT NULL,
      product TEXT, variant TEXT, title TEXT NOT NULL, options TEXT NOT NULL,
      sku TEXT, note TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
      price INTEGER NOT NULL, amount INTEGER NOT NULL, discount INTEGER NOT NULL,
      value INTEGER NOT NULL CHECK (value >= 0), taxes TEXT NOT NULL,
      unbilled_value INTEGER NOT NULL CHECK (unbilled_value >= 0), unbilled_taxes TEXT NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0, returned INTEGER NOT NULL DEFAULT 0,
      to_send INTEGER NOT NULL DEFAULT 0,
      CHECK (cancelled + returned <= quantity)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_order_lines_order ON shop_order_lines (order_id, position)`,
    `CREATE INDEX shop_order_lines_to_send ON shop_order_lines (variant, to_send) WHERE to_send > 0`,
    /* What a draft keeps for its buyer. "kind" is "stock" or "code", and "key" a variant or a code. */
    `CREATE TABLE shop_holds (
      order_id TEXT NOT NULL, kind TEXT NOT NULL,
      key TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      PRIMARY KEY (order_id, kind, key)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_holds_key ON shop_holds (kind, key)`,
    /* "packed" waits for the buyer to come, or for the post. Then it is "sent", or "delivered" once the
       buyer has collected it. An order has one so far. */
    `CREATE TABLE shop_parcels (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, state TEXT NOT NULL,
      tracking_url TEXT, packed_at INTEGER, sent_at INTEGER) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_parcels_order ON shop_parcels (order_id)`,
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
  [
    /* The order of the lists of staff. */
    `CREATE INDEX shop_orders_latest ON shop_orders (coalesce(placed_at, updated_at), id)`,
  ],
  [
    /* The number that the courier gave it, as a scanner reads it. "tracking_url" is there if staff have a
       link instead. */
    `ALTER TABLE shop_parcels ADD COLUMN tracking TEXT`,
  ],
  [
    /* An order can leave in several parcels. A parcel that has left names its pieces here, and "sent" of a
       line counts them. "cancelled" are the pieces that never leave, and "returned" those that came back
       from the buyer. "told_at" of an order isn't used any more. */
    `CREATE TABLE shop_parcel_lines (
      parcel_id TEXT NOT NULL, line_id TEXT NOT NULL, units INTEGER NOT NULL CHECK (units > 0),
      PRIMARY KEY (parcel_id, line_id)) STRICT, WITHOUT ROWID`,
    `ALTER TABLE shop_parcels ADD COLUMN number INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE shop_parcels ADD COLUMN told_at INTEGER`,
    /* The name of whoever sent it, so that the same call sends it a single time. */
    `ALTER TABLE shop_parcels ADD COLUMN once TEXT`,
    `UPDATE shop_parcels SET told_at = (SELECT told_at FROM shop_orders WHERE id = order_id)`,
    `ALTER TABLE shop_order_lines ADD COLUMN sent INTEGER NOT NULL DEFAULT 0`,
    `UPDATE shop_order_lines SET cancelled = cancelled + returned, returned = 0
      WHERE order_id IN (SELECT id FROM shop_orders WHERE fulfilment_state IN ('unsent', 'packed'))`,
    `INSERT INTO shop_parcel_lines SELECT p.id, l.id, l.quantity - l.cancelled
      FROM shop_parcels p JOIN shop_order_lines l ON l.order_id = p.order_id
      WHERE p.state <> 'packed' AND l.kind = 'item' AND l.quantity > l.cancelled`,
    `UPDATE shop_order_lines SET sent = quantity - cancelled WHERE kind = 'item'
      AND order_id IN (SELECT order_id FROM shop_parcels WHERE state <> 'packed')`,
    /* Whether the pieces never left, and nothing came back. */
    `ALTER TABLE shop_returns ADD COLUMN never_left INTEGER NOT NULL DEFAULT 0`,
    `UPDATE shop_returns SET never_left = 1 WHERE order_id IN
      (SELECT id FROM shop_orders WHERE fulfilment_state IN ('unsent', 'packed'))`,
    /* Whatever waits for somebody here. It stays small however many orders were sent. */
    `CREATE INDEX shop_orders_waiting ON shop_orders (coalesce(placed_at, updated_at), id)
      WHERE fulfilment_state IN ('unsent', 'packed', 'part_sent')`,
  ],
  [
    /* Places that staff named once, for several ways of delivery. "regions" are codes of the only country,
       and "postcodes" its postcodes as "rules/postcodes.ts" reads them. */
    `CREATE TABLE shop_zones (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, countries TEXT NOT NULL,
      regions TEXT NOT NULL, postcodes TEXT NOT NULL) STRICT, WITHOUT ROWID`,
  ],
  [
    /* Whose order it is for staff, once it is placed. A guest is a person too. Only "account_id" says who
       sees it on the website, because anybody can type the address of somebody else. */
    `ALTER TABLE shop_orders ADD COLUMN person_id TEXT`,
    `CREATE INDEX shop_orders_person ON shop_orders (person_id, placed_at)
      WHERE person_id IS NOT NULL`,
  ],
  [
    /* What became of a parcel. The pieces of one that is "back" or "lost" are "stranded" until staff have
       decided: "again" makes them wait to be sent, and "cancelled" ends them. "unfit" are those that nobody
       can sell any more. The stock changes with the decision, because the order took its pieces before. */
    `ALTER TABLE shop_parcels ADD COLUMN decided TEXT`,
    `ALTER TABLE shop_parcels ADD COLUMN reported_at INTEGER`,
    `ALTER TABLE shop_parcel_lines ADD COLUMN unfit INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE shop_order_lines ADD COLUMN stranded INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE shop_returns ADD COLUMN parcel INTEGER`,
    /* "looked_at" is when somebody in the shop said what of a parcel that is back can be sold. Until then
       all of it counts as unfit. "arrived_at" is there if a parcel arrived after staff had decided about
       it, until they have seen that. The index has all that wait for staff, as "parcelsThatWait" says. */
    `ALTER TABLE shop_parcels ADD COLUMN looked_at INTEGER`,
    `ALTER TABLE shop_parcels ADD COLUMN arrived_at INTEGER`,
    `CREATE INDEX shop_parcels_waiting ON shop_parcels (reported_at, id, order_id)
      WHERE arrived_at IS NOT NULL OR (state IN ('back', 'lost') AND decided IS NULL)
        OR (state = 'back' AND looked_at IS NULL)`,
  ],
  [
    /* The rates that staff wrote, for a country or a region of it, each from a day on. An empty "kind" is
       what most goods are. "cheaper" is for pieces up to a price. "id" is made of the place, the kind and
       the day, so there is one for each. Pakshi's own rates are in the code. */
    `ALTER TABLE shop_tax_rates ADD COLUMN country TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE shop_tax_rates ADD COLUMN region TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE shop_tax_rates ADD COLUMN kind TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE shop_tax_rates ADD COLUMN cheaper TEXT`,
    /* The tax registration that sells it, and why a line has no tax. */
    `ALTER TABLE shop_orders ADD COLUMN issuer_id TEXT`,
    `ALTER TABLE shop_order_lines ADD COLUMN hs_code TEXT`,
    `ALTER TABLE shop_order_lines ADD COLUMN no_tax TEXT`,
  ],
  [
    `CREATE TABLE shop_stock_settings (low_at INTEGER NOT NULL, told_day TEXT) STRICT`,
    `INSERT INTO shop_stock_settings (low_at) VALUES (4)`,
    `ALTER TABLE shop_variants ADD COLUMN low_at INTEGER`,
    `ALTER TABLE shop_variants ADD COLUMN low_since INTEGER`,
    `ALTER TABLE shop_variants ADD COLUMN low_told INTEGER NOT NULL DEFAULT 0`,
    `UPDATE shop_variants SET low_since = unixepoch() * 1000
      WHERE on_sale = 1 AND counted = 1 AND stock < 4`,
    `CREATE INDEX shop_variants_running_out ON shop_variants
      (counted, stock, title COLLATE NOCASE, product, place, id)
      WHERE on_sale = 1 AND stock IS NOT NULL AND (counted = 0 OR low_since IS NOT NULL)`,
    `CREATE INDEX shop_stock_warnings ON shop_variants (low_since, id)
      WHERE low_since IS NOT NULL AND low_told = 0`,
  ],
  [
    /* A line has two pools, as "rules/books.ts" says. "unbilled" is what of its value hasn't left the shop,
       and "sent" what has left and didn't come back. A parcel has the value of its pieces as they left,
       and the first one carries the delivery too. */
    `ALTER TABLE shop_order_lines ADD COLUMN sent_value INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE shop_order_lines ADD COLUMN sent_taxes TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE shop_parcel_lines ADD COLUMN value INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE shop_parcel_lines ADD COLUMN taxes TEXT NOT NULL DEFAULT '[]'`,
    `INSERT INTO shop_parcel_lines (parcel_id, line_id, units) SELECT p.id, l.id, 1
      FROM shop_parcels p JOIN shop_order_lines l ON l.order_id = p.order_id
      WHERE p.state <> 'packed' AND p.number = 1 AND l.kind = 'delivery'`,
    `UPDATE shop_order_lines SET sent = 1 WHERE kind = 'delivery'
      AND EXISTS (SELECT 1 FROM shop_parcel_lines WHERE line_id = shop_order_lines.id)`,
    `UPDATE shop_order_lines SET sent_value = unbilled_value, sent_taxes = unbilled_taxes
      WHERE sent > 0 AND cancelled + sent = quantity`,
    /* A tax of nothing still has its name and its rate. */
    `UPDATE shop_order_lines SET (unbilled_value, unbilled_taxes) = (SELECT iif(sent_value > 0, 0,
        unbilled_value), iif(sent_value > 0, (SELECT json_group_array(json_set(value, '$.base', 0,
        '$.amount', 0)) FROM json_each(taxes)), unbilled_taxes))`,
    `UPDATE shop_order_lines SET sent_taxes = (SELECT json_group_array(json_set(value, '$.base', 0,
        '$.amount', 0)) FROM json_each(taxes)) WHERE sent_value = 0`,
    `UPDATE shop_parcel_lines SET (value, taxes) = (SELECT sent_value, sent_taxes
      FROM shop_order_lines WHERE id = line_id)`,
  ],
  [
    /* An order that is paid at the door has "pay_by" "cash". "released_at" is when staff may pack an order:
       when it was paid, or placed with cash. What a parcel is to bring is "collect", in whole "cash_unit"s
       of the order, and "cash_payment" is in the books once the courier has it. */
    `ALTER TABLE shop_orders ADD COLUMN pay_by TEXT NOT NULL DEFAULT 'online'`,
    `ALTER TABLE shop_orders ADD COLUMN cash_unit INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE shop_orders ADD COLUMN released_at INTEGER`,
    `ALTER TABLE shop_orders ADD COLUMN paid_once INTEGER NOT NULL DEFAULT 0`,
    `UPDATE shop_orders SET released_at = paid_at`,
    `ALTER TABLE shop_parcels ADD COLUMN collect INTEGER`,
    `ALTER TABLE shop_parcels ADD COLUMN cash_payment TEXT`,
    /* How buyers can pay beside the provider's page. "deliveries" are the only ways of delivery that it goes
       with, and "most" the largest order. */
    `CREATE TABLE shop_ways (
      way TEXT NOT NULL, currency TEXT NOT NULL, is_on INTEGER NOT NULL, fee INTEGER NOT NULL,
      most INTEGER, unit INTEGER NOT NULL, deliveries TEXT,
      PRIMARY KEY (way, currency)) STRICT, WITHOUT ROWID`,
  ],
  [
    /* What a variant costs in a currency that the shop had, and what its maker suggests. "price" is
       empty as long as nobody has written one. An import leaves a row alone that staff have written. */
    `CREATE TABLE shop_prices (
      variant TEXT NOT NULL, currency TEXT NOT NULL,
      price INTEGER CHECK (price >= 0), recommended INTEGER CHECK (recommended >= 0),
      is_staffs INTEGER NOT NULL,
      PRIMARY KEY (variant, currency)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_import_stock (
      variant TEXT PRIMARY KEY, units INTEGER) STRICT, WITHOUT ROWID`,
    `CREATE TABLE shop_import_drafts (
      collection TEXT NOT NULL, entry TEXT NOT NULL, revision TEXT NOT NULL,
      PRIMARY KEY (collection, entry)) STRICT, WITHOUT ROWID`,
  ],
  [
    `CREATE TABLE shop_expected (
      id TEXT PRIMARY KEY, variant TEXT NOT NULL, units INTEGER NOT NULL, day TEXT NOT NULL,
      sells INTEGER NOT NULL, note TEXT, received INTEGER) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_expected_variant ON shop_expected (variant, day, id) WHERE received IS NULL`,
    `CREATE INDEX shop_expected_day ON shop_expected (day) WHERE received IS NULL`,
    `ALTER TABLE shop_order_lines ADD COLUMN on_slip INTEGER`,
  ],
  [
    /* A parcel at a courier. "offered" has what the courier would take for it, until staff choose one of
       "offers" or a day has passed. "address" only tells whether the order has another one by now. "parcel"
       stays with the booking when staff send the pieces again. "said" is what the courier last said about it. */
    `CREATE TABLE shop_bookings (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, courier TEXT NOT NULL,
      state TEXT NOT NULL, offers TEXT NOT NULL, offer TEXT, service TEXT, price INTEGER, currency TEXT,
      reference TEXT, tracking TEXT, tracking_url TEXT, because TEXT, said TEXT,
      parcel INTEGER, items TEXT, delivery_id TEXT,
      address TEXT NOT NULL, box TEXT NOT NULL, at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX shop_bookings_order ON shop_bookings (order_id, at)`,
    `CREATE INDEX shop_bookings_service ON shop_bookings (delivery_id, at) WHERE state = 'booked'`,
    `CREATE INDEX shop_bookings_latest ON shop_bookings (at)`,
    `CREATE INDEX shop_bookings_open ON shop_bookings (state, at) WHERE state IN ('offered', 'asked')`,
    /* From where the shop sends its parcels. It has one row at most. */
    `CREATE TABLE shop_sender (id INTEGER PRIMARY KEY CHECK (id = 1), sender TEXT NOT NULL, boxes TEXT NOT NULL) STRICT`,
  ],
];
