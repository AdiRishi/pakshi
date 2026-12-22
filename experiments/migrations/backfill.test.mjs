import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import assert from "node:assert/strict"
import test from "node:test"
import { localD1 } from "./databases.mjs"
import { applyBatch, planBatch } from "./backfill.mjs"

const directory = [
  { id: 10, aliases: ["Asha Rao", "A. Rao"] },
  { id: 20, aliases: ["Aman Rao", "A. Rao"] },
  { id: 30, aliases: ["José"] },
]

async function open(t) {
  const db = await localD1()
  t.after(() => db.close())
  await db.apply([
    "CREATE TABLE instructors (id INTEGER PRIMARY KEY)",
    "INSERT INTO instructors VALUES (10),(20),(30)",
    "CREATE TABLE courses (id INTEGER PRIMARY KEY, instructor_name TEXT NOT NULL, version INTEGER DEFAULT 1)",
    "INSERT INTO courses(id,instructor_name) VALUES (1,'Asha  Rao'),(2,'Jose\u0301'),(3,'AMAN RAO')",
    "ALTER TABLE courses ADD COLUMN instructor_id INTEGER REFERENCES instructors(id)",
    "CREATE INDEX pending_courses ON courses(id) WHERE instructor_id IS NULL",
  ])
  const base = { modules: true, compatibilityDate: "2026-12-01" }
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          ...base,
          name: "runner",
          script: "export default { fetch() {return new Response(null)} }",
          serviceBindings: { SITE: "site" },
        },
        { ...base, name: "site", scriptPath: "instructors.mjs" },
      ],
    }),
  )
  t.after(() => mf.dispose())
  const { SITE } = await mf.getBindings("runner")
  return { db, next: () => planBatch(db, directory, SITE) }
}

test("a retry preserves an editor's change and picks up the skipped course", async (t) => {
  const { db, next } = await open(t)
  const first = await next()
  await db.apply([
    "UPDATE courses SET instructor_name = 'Aman Rao', version = version + 1 WHERE id = 1",
  ])
  await applyBatch(db, first.changes)
  await applyBatch(db, first.changes)
  const resumed = await next()
  await applyBatch(db, resumed.changes)
  assert.deepEqual(await next(), { kind: "complete" })
  assert.deepEqual(
    await db.rows("SELECT id, instructor_id FROM courses ORDER BY id"),
    [
      { id: 1, instructor_id: 20 },
      { id: 2, instructor_id: 30 },
      { id: 3, instructor_id: 20 },
    ],
  )
})

test("two possible instructors require review before completing the migration", async (t) => {
  const { db, next } = await open(t)
  const first = await next()
  await applyBatch(db, first.changes)
  await db.apply([
    "UPDATE courses SET instructor_name = 'A. Rao', version = version + 1 WHERE id = 3",
  ])
  assert.deepEqual(await next(), { kind: "review", courseId: 3 })
  await db.apply([
    "UPDATE courses SET instructor_name = 'Asha Rao', version = version + 1 WHERE id = 3",
  ])
  const resumed = await next()
  await applyBatch(db, resumed.changes)
  assert.deepEqual(await next(), { kind: "complete" })
  assert.deepEqual(
    await db.rows("SELECT instructor_id FROM courses WHERE id = 3"),
    [{ instructor_id: 10 }],
  )
})
