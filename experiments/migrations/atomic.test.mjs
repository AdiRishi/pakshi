import test from "node:test"
import assert from "node:assert/strict"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { fileURLToPath } from "node:url"
import { decision, reserve, schema, summary } from "./atomic/seats.mjs"
import { classCounters } from "./queries/counter.ts"
import { localPostgres } from "./databases.mjs"

const id = "yoga-monday"
function request(student, quantity = 1, key = student) {
  return { classId: id, key, student, quantity }
}

async function fixture(t, seats = 1) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-12-01",
      modules: ["worker.mjs", "seats.mjs"].map((file) => ({
        type: "ESModule",
        path: fileURLToPath(new URL("./atomic/" + file, import.meta.url)),
      })),
      durableObjects: { ROOM: { className: "Coordinator", useSQLite: true } },
      d1Databases: ["DB"],
    }),
  )
  t.after(() => mf.dispose())
  const db = await mf.getD1Database("DB")
  await db.batch([
    ...schema.map((sql) => db.prepare(sql)),
    db.prepare("INSERT INTO classes(id,remaining) VALUES(?,?)").bind(id, seats),
  ])
  const ns = await mf.getDurableObjectNamespace("ROOM")
  const object = () => ns.get(ns.idFromName(id))
  const inspect = () => db.prepare(summary).bind(id).first()
  return { db, object, inspect }
}

const failDebit = `CREATE TRIGGER fail_debit BEFORE UPDATE ON classes
  BEGIN SELECT RAISE(ABORT,'simulated interruption'); END`

test(
  "a single object can still accept two stale external reads without a lock",
  { timeout: 10000 },
  async (t) => {
    const { object, inspect } = await fixture(t)
    const results = await Promise.all(
      ["Asha", "Priya"].map((s) => object().unguarded(request(s))),
    )
    assert.deepEqual(results, ["reserved", "reserved"])
    assert.deepEqual(await inspect(), { remaining: 0, reserved: 2, version: 3 })
  },
)

test("a mutex protects the last seat while all writers use that object", async (t) => {
  const { object, inspect } = await fixture(t)
  const results = await Promise.all(
    ["Asha", "Priya"].map((s) => object().locked(request(s))),
  )
  assert.deepEqual(results.sort(), ["full", "reserved"])
  assert.deepEqual(await inspect(), { remaining: 0, reserved: 1, version: 2 })
})

test("a mutex cannot roll back an earlier D1 write after the next write fails", async (t) => {
  const { object, inspect, db } = await fixture(t)
  await db.prepare(failDebit).run()
  await assert.rejects(
    object().locked(request("Asha")),
    /simulated interruption/,
  )
  assert.deepEqual(await inspect(), { remaining: 1, reserved: 1, version: 1 })
  await db.prepare("DROP TRIGGER fail_debit").run()
  await object().locked(request("Priya"))
  assert.deepEqual(await inspect(), { remaining: 0, reserved: 2, version: 2 })
})

test("D1 rolls back a decision when its seat update fails", async (t) => {
  const { db, inspect } = await fixture(t)
  await db.prepare(failDebit).run()
  await assert.rejects(reserve(db, request("Asha")), /simulated interruption/)
  assert.equal(await db.prepare(decision).bind(id, "Asha").first(), null)
  assert.deepEqual(await inspect(), { remaining: 1, reserved: 0, version: 1 })
  await db.prepare("DROP TRIGGER fail_debit").run()
  assert.equal(await reserve(db, request("Priya")), "reserved")
  assert.equal(await reserve(db, request("Asha")), "full")
})

test("an object that owns its SQLite data rolls back both writes", async (t) => {
  const { object } = await fixture(t)
  await object().init(id, 1)
  await assert.rejects(
    object().reserve(request("Asha"), true),
    /simulated interruption/,
  )
  assert.deepEqual(JSON.parse(await object().counts(id)), {
    remaining: 1,
    reserved: 0,
    version: 1,
  })
  assert.equal(await object().reserve(request("Priya")), "reserved")
  assert.equal(await object().reserve(request("Asha")), "full")
})

for (const owner of ["D1", "Object"]) {
  async function open(t, seats) {
    const { object, inspect, db } = await fixture(t, seats)
    if (owner === "D1")
      return { book: (request) => reserve(db, request), inspect }
    await object().init(id, seats)
    return {
      book: (request) => object().reserve(request),
      inspect: async () => JSON.parse(await object().counts(id)),
    }
  }

  test(`${owner} grants exactly one of 20 requests for the last seat`, async (t) => {
    const { book, inspect } = await open(t, 1)
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => book(request("student-" + i))),
    )
    assert.equal(results.filter((s) => s === "reserved").length, 1)
    assert.equal(results.filter((s) => s === "full").length, 19)
    assert.deepEqual(await inspect(), { remaining: 0, reserved: 1, version: 2 })
  })

  test(`${owner} consumes a group booking once across concurrent retries and a lost reply`, async (t) => {
    const { book, inspect } = await open(t, 6)
    const group = request("Asha", 2, "booking-1")
    await book(group)
    assert.equal(await book(request("Priya")), "reserved")
    assert.deepEqual(await Promise.all([book(group), book(group)]), [
      "reserved",
      "reserved",
    ])
    assert.equal(await book(request("Asha", 1, "booking-1")), "key-conflict")
    assert.equal(await book(request("Raj", 2, "booking-1")), "key-conflict")
    assert.deepEqual(await inspect(), { remaining: 3, reserved: 3, version: 3 })
  })
}

function d1Counters(db) {
  return classCounters((sql, params) =>
    db
      .prepare(sql)
      .bind(...params)
      .first(),
  )
}

test("concurrent D1 increments keep every change and advance the record version", async (t) => {
  const { db, inspect } = await fixture(t, 0)
  const classes = d1Counters(db)
  await Promise.all(
    Array.from({ length: 20 }, () => classes.increment(id, { remaining: 1 })),
  )
  assert.deepEqual(await inspect(), { remaining: 20, reserved: 0, version: 21 })
})

test("a conditional D1 decrement protects the last seat", async (t) => {
  const { db } = await fixture(t)
  const classes = d1Counters(db)
  const claims = await Promise.all([
    classes.increment(id, { remaining: -1 }),
    classes.increment(id, { remaining: -1 }),
  ])
  assert.deepEqual(claims.map((r) => r.status).sort(), [
    "applied",
    "not-applied",
  ])
})

test("a guarded D1 decrement enforces capacity but a retry can consume another seat", async (t) => {
  const { db } = await fixture(t, 2)
  const classes = d1Counters(db)
  const claim = () => classes.increment(id, { remaining: -1 })
  assert.deepEqual(await claim(), {
    status: "applied",
    record: { remaining: 1, version: 2 },
  })
  assert.deepEqual(await claim(), {
    status: "applied",
    record: { remaining: 0, version: 3 },
  })
  assert.deepEqual(await claim(), { status: "not-applied" })
})

test("a full decision stays full after capacity changes until a new request", async (t) => {
  const { db, inspect } = await fixture(t, 0)
  assert.equal(await reserve(db, request("Priya")), "full")
  await d1Counters(db).increment(id, { remaining: 1 })
  assert.equal(await reserve(db, request("Priya")), "full")
  assert.equal(await reserve(db, request("Priya", 1, "retry-2")), "reserved")
  assert.deepEqual(await inspect(), { remaining: 0, reserved: 1, version: 3 })
})

test("a conditional Postgres decrement protects the last seat across connections", async (t) => {
  const db = await localPostgres()
  t.after(() => db.close())
  await db.apply([
    schema[0],
    "INSERT INTO classes(id, remaining) VALUES ('yoga-monday',1)",
  ])
  const peers = await Promise.all([db.connect(), db.connect()])
  const clients = peers.map((peer) =>
    classCounters(async (sql, params) => {
      let index = 0
      const result = await peer.query(
        sql.replaceAll("?", () => "$" + ++index),
        params,
      )
      return result.rows[0] ?? null
    }),
  )
  const claims = await Promise.all(
    clients.map((c) => c.increment(id, { remaining: -1 })),
  )
  assert.deepEqual(claims.map((r) => r.status).sort(), [
    "applied",
    "not-applied",
  ])
  assert.deepEqual(await db.rows("SELECT remaining,version FROM classes"), [
    { remaining: 0, version: 2 },
  ])
})
