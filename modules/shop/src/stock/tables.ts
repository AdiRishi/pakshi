export const stockTables = [
  `CREATE TABLE shop_locations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT,
    pickup INTEGER NOT NULL CHECK (pickup = 0 OR address IS NOT NULL),
    instructions TEXT, active INTEGER NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0)
  ) STRICT, WITHOUT ROWID`,
  `INSERT INTO shop_locations (id, name, pickup, active, revision) VALUES ('main', 'Main', 0, 1, 1)`,
  `CREATE TABLE shop_stock_actions (once TEXT PRIMARY KEY, request TEXT NOT NULL) STRICT, WITHOUT ROWID`,
];
