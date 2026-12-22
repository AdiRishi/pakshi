import assert from "node:assert/strict"
import test from "node:test"
import { localD1, localPostgres } from "./databases.mjs"
import { migrate } from "./migrate.mjs"

const runtimeV1 = {
  owner: "pakshi",
  revision: 1,
  statements: [
    "CREATE TABLE pk_customers (id TEXT PRIMARY KEY, name TEXT NOT NULL)",
    "CREATE TABLE active_release (generation INTEGER, runtime INTEGER, app INTEGER, sdk INTEGER)",
    "INSERT INTO active_release VALUES (1,1,1,1)",
  ],
}
const siteV1 = {
  owner: "site",
  revision: 1,
  statements: [
    "CREATE TABLE courses (id TEXT PRIMARY KEY, title TEXT NOT NULL)",
  ],
}
const runtimeV2 = {
  owner: "pakshi",
  revision: 2,
  statements: ["ALTER TABLE pk_customers ADD COLUMN locale TEXT"],
}
const siteV2 = {
  owner: "site",
  revision: 2,
  statements: ["ALTER TABLE courses ADD COLUMN summary TEXT"],
}

// These fixtures model a host that already serializes releases for one environment.
const runtime = new Map([
  [1, { supported: [1], changes: [runtimeV1] }],
  [2, { supported: [1, 2], changes: [runtimeV1, runtimeV2] }],
  [3, { supported: [2], changes: [runtimeV1, runtimeV2] }],
])
const apps = new Map([
  [1, [siteV1]],
  [2, [siteV1, siteV2]],
])

async function current(db) {
  const [release] = await db.rows(
    "SELECT generation, runtime, app, sdk FROM active_release",
  )
  return release
}

async function deploy(db, base, requested) {
  const active = await current(db)
  if (active.generation !== base.generation) return "replan"
  const next = { ...active, ...requested }
  const host = runtime.get(next.runtime)
  if (!host.supported.includes(next.sdk)) return "incompatible"
  await migrate(db, [...host.changes, ...apps.get(next.app)])
  await db.apply([
    `UPDATE active_release SET generation=generation+1, runtime=${next.runtime}, app=${next.app}, sdk=${next.sdk}`,
  ])
  return "active"
}

async function initialized(t, open) {
  const db = await open()
  t.after(() => db.close())
  await migrate(db, [runtimeV1, siteV1])
  await db.apply([
    "INSERT INTO pk_customers (id, name) VALUES ('c1','Priya')",
    "INSERT INTO courses (id, title) VALUES ('t1','First aid')",
  ])
  return db
}

for (const [name, open] of [
  ["D1", localD1],
  ["Postgres", localPostgres],
]) {
  test(`${name}: a queued site release cannot undo a runtime upgrade`, async (t) => {
    const db = await initialized(t, open)
    const base = await current(db)
    assert.equal(await deploy(db, base, { runtime: 2 }), "active")
    await db.apply([
      "UPDATE pk_customers SET locale='en-GB' WHERE id='c1'",
      "UPDATE courses SET title='Workplace first aid' WHERE id='t1'",
    ])
    assert.equal(await deploy(db, base, { app: 2 }), "replan")
    assert.equal(await deploy(db, await current(db), { app: 2 }), "active")
    assert.deepEqual(await current(db), {
      generation: 3,
      runtime: 2,
      app: 2,
      sdk: 1,
    })
    assert.deepEqual(await db.rows("SELECT name, locale FROM pk_customers"), [
      { name: "Priya", locale: "en-GB" },
    ])
    assert.deepEqual(await db.rows("SELECT title, summary FROM courses"), [
      { title: "Workplace first aid", summary: null },
    ])
  })

  test(`${name}: a site can change its collection before upgrading Pakshi and its SDK`, async (t) => {
    const db = await initialized(t, open)
    assert.equal(await deploy(db, await current(db), { app: 2 }), "active")
    await db.apply(["UPDATE courses SET summary='Two days' WHERE id='t1'"])
    assert.equal(
      await deploy(db, await current(db), { sdk: 2 }),
      "incompatible",
    )
    assert.equal(await deploy(db, await current(db), { runtime: 2 }), "active")
    assert.equal(
      await deploy(db, await current(db), { runtime: 3 }),
      "incompatible",
    )
    assert.equal(await deploy(db, await current(db), { sdk: 2 }), "active")
    assert.equal(await deploy(db, await current(db), { runtime: 3 }), "active")
    assert.deepEqual(await db.rows("SELECT summary FROM courses"), [
      { summary: "Two days" },
    ])
  })
}
