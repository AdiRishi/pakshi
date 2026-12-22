import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import pg from "pg"

const logMigration =
  "INSERT INTO migration_history (owner, revision, digest) VALUES"

export async function localD1() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      compatibilityDate: "2026-12-01",
      script: "export default { fetch() { return new Response('ok') } }",
      d1Databases: ["DB"],
    }),
  )
  const db = await mf.getD1Database("DB")
  const query = (sql) => db.prepare(sql).all()
  return {
    binding: db,
    query,
    batch: (changes) =>
      db.batch(
        changes.map(({ sql, values }) => db.prepare(sql).bind(...values)),
      ),
    async rows(sql) {
      return (await query(sql)).results
    },
    async apply(statements, entry) {
      const batch = statements.map((sql) => db.prepare(sql))
      if (entry)
        batch.push(db.prepare(logMigration + " (?, ?, ?)").bind(...entry))
      await db.batch(batch)
    },
    close: () => mf.dispose(),
  }
}

export async function localPostgres() {
  const host = process.env.PAKSHI_TEST_SOCKET
  if (!host || !/^\/tmp\/pakshi-migration-db\.[A-Za-z0-9]{8}$/.test(host)) {
    throw new Error("Use pnpm test to create a private test instance")
  }
  const config = {
    host,
    port: 5432,
    database: "postgres",
    user: "researcher",
  }
  const client = new pg.Client(config)
  await client.connect()
  const schema = "fixture_" + crypto.randomUUID().replaceAll("-", "")
  await client.query(`CREATE SCHEMA ${schema}`)
  await client.query(`SET search_path TO ${schema}`)
  const connections = [client]
  return {
    async connect() {
      const peer = new pg.Client(config)
      await peer.connect()
      connections.push(peer)
      await peer.query(`SET search_path TO ${schema}`)
      return peer
    },
    async rows(sql) {
      return (await client.query(sql)).rows
    },
    async apply(statements, entry) {
      await client.query("BEGIN")
      try {
        for (const sql of statements) await client.query(sql)
        if (entry) await client.query(logMigration + " ($1, $2, $3)", entry)
        await client.query("COMMIT")
      } catch (error) {
        await client.query("ROLLBACK")
        throw error
      }
    },
    close: () => Promise.all(connections.map((connection) => connection.end())),
  }
}
