import assert from "node:assert/strict"
import { mf } from "./d1.ts"
import { drizzle as sqlite } from "drizzle-orm/d1"
import { drizzle as postgres } from "drizzle-orm/node-postgres"
import { sqliteTable, integer, text } from "drizzle-orm/sqlite-core"
import { sql, eq } from "drizzle-orm"
import {
  Kysely,
  PostgresDialect,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  DummyDriver,
  sql as k,
} from "kysely"
import pg from "pg"

const socket = process.argv[2]
assert.match(
  socket ?? "",
  /^\/tmp\/booking-db\.[a-zA-Z0-9]{8}$/,
  "Use pnpm test",
)
const pool = new pg.Pool({
  host: socket,
  port: 5432,
  user: "researcher",
  database: "postgres",
  max: 10,
})
const d1 = await mf.getD1Database("DB")
const ddl = [
  "CREATE TABLE IF NOT EXISTS runs (id integer PRIMARY KEY, capacity integer NOT NULL)",
  "CREATE TABLE IF NOT EXISTS bookings (id integer PRIMARY KEY, run_id integer NOT NULL REFERENCES runs(id), status text NOT NULL DEFAULT 'pending')",
  "CREATE INDEX IF NOT EXISTS by_run_status ON bookings(run_id,status)",
  "DELETE FROM bookings",
  "DELETE FROM runs",
  "INSERT INTO runs VALUES (1,1),(2,2)",
  "INSERT INTO bookings(id, run_id) VALUES (11,1),(12,1),(21,2),(22,2),(23,2)",
]

const d = sqlite(d1)
const p = postgres(pool)
const bookings = sqliteTable("bookings", {
  id: integer().primaryKey(),
  status: text().notNull(),
  run_id: integer().notNull(),
})
const eligible = (id: number) => sql`id = ${id} AND status = 'pending' AND (
    SELECT COUNT(*) FROM bookings b
    WHERE b.run_id = bookings.run_id AND b.status = 'confirmed'
  ) < (SELECT capacity FROM runs WHERE id = bookings.run_id)`
const grant = (id: number) =>
  sql`UPDATE bookings SET status = 'confirmed' WHERE ${eligible(id)}`
const read = (id: number) => sql`SELECT status FROM bookings WHERE id = ${id}`
const lock = (id: number) =>
  sql`SELECT id FROM runs WHERE id = (SELECT run_id FROM bookings WHERE id = ${id}) FOR UPDATE`

async function drizzleD1(id: number) {
  const [, result] = await d.batch([
    d.update(bookings).set({ status: "confirmed" }).where(eligible(id)),
    d
      .select({ status: bookings.status })
      .from(bookings)
      .where(eq(bookings.id, id)),
  ])
  return result[0].status === "confirmed"
}
async function drizzlePg(id: number) {
  return p.transaction(async (tx) => {
    await tx.execute(lock(id))
    await tx.execute(grant(id))
    return (
      (await tx.execute<{ status: string }>(read(id))).rows[0].status ===
      "confirmed"
    )
  })
}

type Tables = {
  runs: { id: number; capacity: number }
  bookings: { id: number; run_id: number; status: string }
}
const kd = new Kysely<Tables>({
  dialect: {
    createAdapter: () => new SqliteAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new SqliteIntrospector(db),
    createQueryCompiler: () => new SqliteQueryCompiler(),
  },
})
const kp = new Kysely<Tables>({ dialect: new PostgresDialect({ pool }) })
const change = (db: Kysely<Tables>, id: number) =>
  db
    .updateTable("bookings")
    .set({ status: "confirmed" })
    .where("id", "=", id)
    .where("status", "=", "pending")
    .where(({ selectFrom, eb }) =>
      eb(
        selectFrom("bookings as b")
          .select(k<number>`count(*)`.as("n"))
          .whereRef("b.run_id", "=", "bookings.run_id")
          .where("b.status", "=", "confirmed"),
        "<",
        selectFrom("runs")
          .select("capacity")
          .whereRef("runs.id", "=", "bookings.run_id"),
      ),
    )
const report = (db: Kysely<Tables>, id: number) =>
  db.selectFrom("bookings").select("status").where("id", "=", id)
async function kyselyD1(id: number) {
  const queries = [change(kd, id).compile(), report(kd, id).compile()]
  const [, result] = await d1.batch<Pick<Tables["bookings"], "status">>(
    queries.map((q) => d1.prepare(q.sql).bind(...q.parameters)),
  )
  return result.results[0].status === "confirmed"
}
async function kyselyPg(id: number) {
  return kp.transaction().execute(async (tx) => {
    await tx
      .selectFrom("runs")
      .select("id")
      .where(
        "id",
        "=",
        tx.selectFrom("bookings").select("run_id").where("id", "=", id),
      )
      .forUpdate()
      .execute()
    await change(tx, id).execute()
    return (
      (await report(tx, id).executeTakeFirstOrThrow()).status === "confirmed"
    )
  })
}
async function showRace() {
  // Both writes must finish before either transaction commits.
  const barrier = Promise.withResolvers<void>()
  let waiting = 0
  async function withoutRunLock(id: number) {
    return p.transaction(async (tx) => {
      await tx.execute(grant(id))
      if (++waiting === 2) barrier.resolve()
      await barrier.promise
      return (await tx.execute<{ status: string }>(read(id))).rows[0].status
    })
  }
  const results = await Promise.all([withoutRunLock(11), withoutRunLock(12)])
  console.log("Postgres without the run lock, one seat available", results)
}

async function check(confirm: (id: number) => Promise<boolean>) {
  const pair = await Promise.all([confirm(11), confirm(12)])
  assert.deepEqual(pair.toSorted(), [false, true])
  assert.deepEqual(await Promise.all([confirm(11), confirm(12)]), pair)
  assert.deepEqual(await Promise.all([confirm(21), confirm(21)]), [true, true])
  assert.equal(await confirm(22), true)
  assert.equal(await confirm(23), false)
}
try {
  for (const [dialect, confirm] of [
    ["d1", drizzleD1],
    ["pg", drizzlePg],
    ["d1", kyselyD1],
    ["pg", kyselyPg],
  ] as const) {
    for (const stmt of ddl) {
      if (dialect === "pg") await pool.query(stmt)
      else await d1.prepare(stmt).run()
    }
    await check(confirm)
    console.log(confirm.name, "OK")
  }
  for (const stmt of ddl) await pool.query(stmt)
  await showRace()
} finally {
  await mf.dispose()
  await kp.destroy()
}
