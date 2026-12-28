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
  `CREATE VIEW shop_inventory AS SELECT i.*,
    coalesce((SELECT sum(l.to_send * c.units) FROM shop_order_components c
      JOIN shop_order_lines l ON l.order_id=c.order_id AND l.variant=c.variant
      WHERE c.item=i.id AND l.to_send>0),0) AS promised
    FROM shop_items i`,
];
