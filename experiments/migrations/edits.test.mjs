import assert from "node:assert/strict"
import test from "node:test"
import { localD1, localPostgres } from "./databases.mjs"
import { courseRecords } from "./queries/edits.ts"
import { courseForm } from "./queries/course-form.ts"

async function d1Client(db) {
  const session = db.binding.withSession("first-primary")
  return courseRecords((sql, values) =>
    session
      .prepare(sql)
      .bind(...values)
      .first(),
  )
}

async function postgresClient(db) {
  const peer = await db.connect()
  return courseRecords(async (sql, values) => {
    let index = 0
    const result = await peer.query(
      sql.replaceAll("?", () => "$" + ++index),
      values,
    )
    return result.rows[0] ?? null
  })
}

for (const [label, open, connect] of [
  ["D1", localD1, d1Client],
  ["Postgres", localPostgres, postgresClient],
]) {
  async function editors(t) {
    const db = await open()
    t.after(() => db.close())
    await db.apply([
      `CREATE TABLE courses(
        id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL,
        price INTEGER NOT NULL CHECK (price >= 0), status TEXT NOT NULL CHECK (status IN ('draft','published'))
      )`,
      "INSERT INTO courses VALUES ('yoga',1,'Yoga',2000,'draft')",
    ])
    const [a, b] = await Promise.all([connect(db), connect(db)])
    const [first, second] = await Promise.all([a.get("yoga"), b.get("yoga")])
    return { a, b, first, second }
  }

  test(`${label} keeps concurrent title and price edits even when forms submit both fields`, async (t) => {
    const { a, b, first, second } = await editors(t)
    const saves = await Promise.all([
      courseForm(a).save(first, { title: "Morning yoga", price: 2000 }),
      courseForm(b).save(second, { title: "Yoga", price: 2500 }),
    ])
    assert.deepEqual(
      saves.map((r) => r.status),
      ["saved", "saved"],
    )
    const current = await a.get("yoga")
    assert.equal(current.title, "Morning yoga")
    assert.equal(current.price, 2500)
  })

  test(`${label} identifies the winning price and lets the other editor review it`, async (t) => {
    const { a, b, first, second } = await editors(t)
    const saves = await Promise.all([
      courseForm(a).save(first, { price: 2500 }),
      courseForm(b).save(second, { price: 3000 }),
    ])
    const winner = saves.find((r) => r.status === "saved")
    const conflict = saves.find((r) => r.status === "conflict")
    assert.ok(winner)
    assert.ok(conflict)
    assert.deepEqual(conflict.current, winner.record)
    assert.deepEqual(await a.get("yoga"), winner.record)
    assert.equal(winner.record.price, saves[0] === winner ? 2500 : 3000)
    const reviewed = await courseForm(b).save(conflict.current, { price: 2750 })
    assert.equal(reviewed.status, "saved")
    assert.equal((await a.get("yoga")).price, 2750)
  })

  test(`${label} a conflict on one field leaves the whole submission unapplied`, async (t) => {
    const { a, b, first, second } = await editors(t)
    await courseForm(a).save(first, { price: 2500 })
    const stale = await courseForm(b).save(second, {
      price: 3000,
      title: "New title",
    })
    assert.equal(stale.status, "conflict")
    assert.equal((await a.get("yoga")).title, "Yoga")
  })

  test(`${label} repeating a save after a lost reply preserves later edits and the version`, async (t) => {
    const { a, b, first } = await editors(t)
    await courseForm(a).save(first, { price: 2500 })
    const corrected = await courseForm(b).save(await b.get("yoga"), {
      title: "Morning yoga",
    })
    const retry = await courseForm(a).save(first, { price: 2500 })
    assert.equal(retry.status, "unchanged")
    assert.deepEqual(await a.get("yoga"), corrected.record)
  })

  test(`${label} a delayed retry respects an editor who deliberately restored the original price`, async (t) => {
    const { a, b, first } = await editors(t)
    await courseForm(a).save(first, { price: 2500 })
    const restored = await courseForm(b).save(await b.get("yoga"), {
      price: 2000,
    })
    const retry = await courseForm(a).save(first, { price: 2500 })
    assert.deepEqual(await b.get("yoga"), restored.record)
    assert.equal(retry.status, "conflict")
  })

  test(`${label} a form more than one revision behind asks for review even after two title edits`, async (t) => {
    const { a, b, first, second } = await editors(t)
    const correction = await courseForm(a).save(first, { title: "New title" })
    await courseForm(a).save(correction.record, { title: "Morning yoga" })
    const stale = await courseForm(b).save(second, { price: 2500 })
    assert.equal(stale.status, "conflict")
    assert.equal(stale.current.title, "Morning yoga")
    assert.equal((await a.get("yoga")).price, 2000)
  })

  test(`${label} competing price changes still conflict after another editor changes the title`, async (t) => {
    const { a, b, first, second } = await editors(t)
    await courseForm(a).save(first, { title: "Morning yoga" })
    const results = await Promise.all([
      courseForm(a).save(first, { price: 2500 }),
      courseForm(b).save(second, { price: 3000 }),
    ])
    assert.deepEqual(results.map((r) => r.status).sort(), ["conflict", "saved"])
    const current = await a.get("yoga")
    assert.equal(current.title, "Morning yoga")
    assert.equal(current.price, results[0].status === "saved" ? 2500 : 3000)
  })

  test(`${label} publication cannot approve a price the reviewer never saw`, async (t) => {
    const { a, b, first, second } = await editors(t)
    await courseForm(a).save(first, { price: 2500 })
    const approval = await b.update("yoga", {
      ifVersion: second.version,
      changes: { status: "published" },
    })
    assert.equal(approval.status, "conflict")
    assert.equal(approval.current.price, 2500)
    assert.equal((await b.get("yoga")).status, "draft")
  })

  test(`${label} a stale draft cannot silently change an already published price`, async (t) => {
    const { a, b, first, second } = await editors(t)
    await a.update("yoga", {
      ifVersion: first.version,
      changes: { status: "published" },
    })
    const late = await courseForm(b).save(second, { price: 2500 })
    assert.equal(late.status, "closed")
    assert.equal((await b.get("yoga")).price, 2000)
  })

  test(`${label} stale deletion needs review and a late edit never recreates a deleted course`, async (t) => {
    const { a, b, first, second } = await editors(t)
    const edit = await courseForm(a).save(first, { title: "Morning yoga" })
    const stale = await b.remove("yoga", { ifVersion: second.version })
    assert.equal(stale.status, "conflict")
    assert.equal(stale.current.title, "Morning yoga")
    assert.equal(
      (await b.remove("yoga", { ifVersion: stale.current.version })).status,
      "deleted",
    )
    assert.equal(
      (await courseForm(a).save(edit.record, { price: 2500 })).status,
      "missing",
    )
    assert.equal(await a.get("yoga"), null)
  })
}
