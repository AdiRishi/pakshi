import { localD1 } from "./databases.mjs"

const db = await localD1()
try {
  await db.apply([
    "CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL)",
    "CREATE TABLE coupled (id TEXT PRIMARY KEY, customer_id TEXT REFERENCES customers(id) ON DELETE CASCADE)",
    "CREATE TABLE independent (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL)",
    "INSERT INTO customers VALUES ('c1', 'Priya')",
    "INSERT INTO coupled VALUES ('b1', 'c1')",
    "INSERT INTO independent VALUES ('b1', 'c1')",
  ])
  const counts = () =>
    db.rows(`SELECT
    (SELECT count(*) FROM customers) AS customers,
    (SELECT count(*) FROM coupled) AS coupled,
    (SELECT count(*) FROM independent) AS independent`)
  console.log("Before rebuilding customers", await counts())
  await db.apply([
    "PRAGMA defer_foreign_keys = ON",
    "CREATE TABLE replacement (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT)",
    "INSERT INTO replacement (id, name) SELECT id, name FROM customers",
    "DROP TABLE customers",
    "ALTER TABLE replacement RENAME TO customers",
  ])
  console.log("After rebuilding customers", await counts())
  console.log(
    "Foreign key violations",
    await db.rows("PRAGMA foreign_key_check"),
  )
} finally {
  await db.close()
}
