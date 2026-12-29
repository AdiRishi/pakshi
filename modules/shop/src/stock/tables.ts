export const stockTables = [
  `CREATE TABLE shop_locations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT,
    pickup INTEGER NOT NULL CHECK (pickup = 0 OR address IS NOT NULL),
    instructions TEXT, active INTEGER NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0)
  ) STRICT, WITHOUT ROWID`,
  `INSERT INTO shop_locations (id, name, pickup, active, revision) VALUES ('main', 'Main', 0, 1, 1)`,
  `CREATE TABLE shop_stock_actions (once TEXT PRIMARY KEY, request TEXT NOT NULL) STRICT, WITHOUT ROWID`,
  `CREATE TABLE shop_items (
    id TEXT PRIMARY KEY, name TEXT, created_by TEXT UNIQUE REFERENCES shop_stock_actions(once), stock INTEGER DEFAULT 0,
    counted INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`,
  `CREATE INDEX shop_items_short ON shop_items (id) WHERE stock < 0`,
  `CREATE TABLE shop_levels (
    item TEXT NOT NULL REFERENCES shop_items(id), location TEXT NOT NULL REFERENCES shop_locations(id),
    on_shelf INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(item,location)
  ) STRICT, WITHOUT ROWID`,
  `CREATE INDEX shop_levels_location ON shop_levels(location,item)`,
  `CREATE TABLE shop_components (
    variant TEXT NOT NULL REFERENCES shop_variants(id), item TEXT NOT NULL REFERENCES shop_items(id),
    units INTEGER NOT NULL CHECK (units > 0), PRIMARY KEY (variant, item)
  ) STRICT, WITHOUT ROWID`,
  `CREATE INDEX shop_components_item ON shop_components (item,variant)`,
  `CREATE TABLE shop_order_components (
    order_id TEXT NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
    variant TEXT NOT NULL REFERENCES shop_variants(id), item TEXT NOT NULL REFERENCES shop_items(id),
    units INTEGER NOT NULL CHECK (units > 0), PRIMARY KEY (order_id, variant, item)
  ) STRICT, WITHOUT ROWID`,
  `CREATE INDEX shop_order_components_item ON shop_order_components (item,variant,order_id)`,
  // Kits can change after sale. Seek each distinct variant in the snapshots, then look up
  // only its unsent lines. CROSS JOIN keeps SQLite from looping over past orders for each line.
  `CREATE VIEW shop_commitments AS
    SELECT i.id AS item, i.stock, l.id, l.order_id, l.position,
      c.units AS per_unit, l.to_send*c.units AS units
    FROM shop_items i CROSS JOIN shop_order_lines l CROSS JOIN shop_order_components c
    WHERE c.order_id=l.order_id AND c.variant=l.variant AND c.item=i.id
      AND l.to_send>0 AND l.variant IN (
        WITH RECURSIVE variants(id) AS (
          SELECT min(variant) FROM shop_order_components WHERE item=i.id
          UNION ALL SELECT (SELECT min(variant) FROM shop_order_components
            WHERE item=i.id AND variant>variants.id) FROM variants WHERE id IS NOT NULL
        ) SELECT id FROM variants
      )`,
  `CREATE VIEW shop_inventory AS SELECT i.*,
    coalesce((SELECT sum(units) FROM shop_commitments WHERE item=i.id),0) AS promised
    FROM shop_items i`,
  `CREATE TABLE shop_transfers (
    id TEXT PRIMARY KEY REFERENCES shop_stock_actions(once),
    origin TEXT NOT NULL REFERENCES shop_locations(id), destination TEXT NOT NULL REFERENCES shop_locations(id),
    at INTEGER NOT NULL, note TEXT, by TEXT, CHECK (origin<>destination)
  ) STRICT, WITHOUT ROWID`,
  `CREATE TABLE shop_transfer_lines (
    transfer TEXT NOT NULL REFERENCES shop_transfers(id),item TEXT NOT NULL REFERENCES shop_items(id),
    units INTEGER NOT NULL CHECK (units>0), received INTEGER NOT NULL DEFAULT 0 CHECK (received>=0),
    damaged INTEGER NOT NULL DEFAULT 0 CHECK (damaged>=0),missing INTEGER NOT NULL DEFAULT 0 CHECK (missing>=0),
    remaining INTEGER AS (units-received-damaged-missing) CHECK (remaining>=0),
    PRIMARY KEY(transfer,item)
  ) STRICT, WITHOUT ROWID`,
  `CREATE INDEX shop_transfers_by_item ON shop_transfer_lines(item,transfer)`,
  `CREATE INDEX shop_in_transit ON shop_transfer_lines(transfer) WHERE remaining>0`,
  `CREATE TABLE shop_reservations (
    id TEXT NOT NULL REFERENCES shop_stock_actions(once), item TEXT NOT NULL REFERENCES shop_items(id),
    units INTEGER NOT NULL CHECK(units>0),until INTEGER NOT NULL,at INTEGER NOT NULL,by TEXT,released INTEGER,
    PRIMARY KEY(id,item)
  ) STRICT`,
  `CREATE INDEX shop_reserved ON shop_reservations(item,until) WHERE released IS NULL`,
  `CREATE INDEX shop_reservation_history ON shop_reservations(item,at)`,
  `CREATE TABLE shop_parcel_stock (
    parcel TEXT NOT NULL REFERENCES shop_parcels(id) ON DELETE CASCADE, item TEXT NOT NULL,
    location TEXT NOT NULL,units INTEGER NOT NULL CHECK(units>0),
    FOREIGN KEY(item,location) REFERENCES shop_levels(item,location),
    PRIMARY KEY(parcel,item,location)
  ) STRICT, WITHOUT ROWID`,
];
