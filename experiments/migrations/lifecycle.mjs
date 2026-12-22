import assert from "node:assert/strict"
import { localD1 } from "./databases.mjs"

const db = await localD1()
try {
  const initial = [
    "CREATE TABLE relational (id TEXT PRIMARY KEY, title TEXT NOT NULL, instructor TEXT NOT NULL)",
    "CREATE TABLE documents (id TEXT PRIMARY KEY, body TEXT NOT NULL)",
    "INSERT INTO relational VALUES ('first','First aid','Asha')",
    `INSERT INTO documents VALUES ('first','{"title":"First aid","instructor":"Asha"}')`,
  ]
  await db.apply(initial)
  await assert.rejects(
    db.apply([
      "INSERT INTO relational(id,title) VALUES ('second','Breathing')",
    ]),
    /NOT NULL/i,
  )
  await db.apply([
    `INSERT INTO documents VALUES ('second','{"title":"Breathing"}')`,
  ])
  const rows = await db.rows("SELECT body FROM documents ORDER BY id")
  const oldReader = (row) => typeof JSON.parse(row.body).instructor === "string"
  assert.equal(oldReader(rows[0]), true)
  assert.equal(oldReader(rows[1]), false)
  console.log(
    "Required field removed: SQL rejected the insert. JSON accepted an incompatible record.",
  )
} finally {
  await db.close()
}
