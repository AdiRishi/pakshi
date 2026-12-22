import assert from "node:assert/strict"
import test from "node:test"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"

async function setup(t) {
  const base = { modules: true, compatibilityDate: "2026-12-01" }
  const login = (session) => ({
    name: "runtime",
    entrypoint: "Notifications",
    props: { session },
  })
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          ...base,
          name: "runtime",
          scriptPath: "build/notifications.js",
          d1Databases: { DB: "abhyas" },
        },
        {
          ...base,
          name: "management",
          script: "export default {}",
          serviceBindings: {
            READ: login("diagnostics"),
            FULL: login("site-access"),
          },
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  const db = await mf.getD1Database("DB", "runtime")
  await db.exec(
    [
      "CREATE TABLE notifications(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, recipient TEXT NOT NULL, state TEXT NOT NULL, queued_by TEXT, queued_at INTEGER);",
      "INSERT INTO notifications VALUES ('first',1,'admissions@example.test','failed',NULL,NULL),('other',1,'accounts@example.test','failed',NULL,NULL);",
      "CREATE TABLE sessions(id TEXT PRIMARY KEY,actor TEXT NOT NULL,expires INTEGER NOT NULL);",
      "INSERT INTO sessions VALUES ('diagnostics','sara',unixepoch()+3600),('site-access','sara',unixepoch()+3600);",
      "CREATE TABLE scopes(session TEXT,scope TEXT,PRIMARY KEY(session,scope));",
      "INSERT INTO scopes VALUES ('diagnostics','notifications.read'),('site-access','notifications.read'),('site-access','notifications.retry');",
      "CREATE TABLE grants(actor TEXT,scope TEXT,PRIMARY KEY(actor,scope));",
      "INSERT INTO grants VALUES ('sara','notifications.read'),('sara','notifications.retry');",
      "CREATE VIEW effective_permissions AS SELECT s.id AS session,s.actor AS actor,g.scope AS scope FROM sessions s JOIN scopes c ON c.session=s.id JOIN grants g ON g.actor=s.actor AND g.scope=c.scope WHERE s.expires>unixepoch();",
    ].join("\n"),
  )
  const { READ, FULL } = await mf.getBindings("management")
  return { db, read: READ, full: FULL }
}

async function denied(client, id = "first") {
  const result = await client.retry(id, 1)
  assert.equal(result.error, "forbidden")
  assert.equal(result.scope, "notifications.retry")
}

test("one person's restricted session stays read-only while the full login can retry multiple deliveries", async (t) => {
  const { read, full } = await setup(t)
  for (const id of ["first", "other"]) {
    assert.equal((await read.getState(id)).state, "failed")
    await denied(read, id)
    assert.equal(await full.retry(id, 1), "queued")
    assert.equal((await read.getState(id)).state, "queued")
  }
})

test("removing staff permission takes effect on an existing login", async (t) => {
  const { db, full } = await setup(t)
  assert.equal(await full.retry("first", 1), "queued")
  await db.exec("DELETE FROM grants WHERE scope='notifications.retry'")
  await denied(full, "other")
  assert.equal((await full.getState("other")).state, "failed")
})

test("an expired login loses both read and retry access", async (t) => {
  const { db, read, full } = await setup(t)
  await db.exec(
    "UPDATE sessions SET expires=unixepoch() WHERE id='site-access'",
  )
  assert.equal((await full.getState("first")).error, "forbidden")
  await denied(full)
  assert.equal((await read.getState("first")).state, "failed")
})

test("only a login with read access can distinguish a missing notification", async (t) => {
  const { db, read, full } = await setup(t)
  await db.exec(
    "DELETE FROM scopes WHERE session='site-access' AND scope='notifications.read'",
  )
  assert.equal(await read.getState("missing"), null)
  for (const id of ["missing", "first"]) {
    const result = await full.getState(id)
    assert.equal(result.error, "forbidden")
    assert.equal(result.scope, "notifications.read")
  }
})

test("concurrent retries queue a single attempt", async (t) => {
  const { full } = await setup(t)
  const retry = () => full.retry("first", 1)
  assert.deepEqual((await Promise.all([retry(), retry()])).sort(), [
    "blocked",
    "queued",
  ])
})

test("a changed destination invalidates a stale retry", async (t) => {
  const { db, full } = await setup(t)
  const { revision } = await full.getState("first")
  await db.exec(
    "UPDATE notifications SET recipient='new@example.test',revision=revision+1 WHERE id='first'",
  )
  assert.equal(await full.retry("first", revision), "blocked")
  assert.equal((await full.getState("first")).state, "failed")
})

test("a timeout with an unknown delivery outcome requires reconciliation", async (t) => {
  const { db, full } = await setup(t)
  await db.exec("UPDATE notifications SET state='unknown' WHERE id='first'")
  assert.equal(await full.retry("first", 1), "blocked")
  assert.equal((await full.getState("first")).state, "unknown")
})

test("an old request cannot retry a later failure of the same email", async (t) => {
  const { db, full } = await setup(t)
  assert.equal(await full.retry("first", 1), "queued")
  await db.exec(
    "UPDATE notifications SET state='failed',revision=revision+1 WHERE id='first'",
  )
  assert.equal(await full.retry("first", 1), "blocked")
  assert.equal((await full.getState("first")).state, "failed")
})
