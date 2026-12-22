import { prepare } from "./plan.mjs"
import { siteData, move } from "./site.ts"
import { localPostgres } from "../databases.mjs"
import { schema } from "./fixture.mjs"

async function commit(client, key, changes) {
  const { plan, digest } = await prepare(key, changes)
  await client.query("BEGIN")
  try {
    const inserted = await client.query(
      "INSERT INTO commits VALUES ($1,$2,'pending') ON CONFLICT DO NOTHING RETURNING request_id",
      [key, digest],
    )
    if (inserted.rowCount === 1) {
      let status = "committed"
      for (const { collection, id, version } of plan) {
        const current = await client.query(
          `SELECT version FROM ${collection} WHERE id=$1 FOR UPDATE`,
          [id],
        )
        if (current.rows[0]?.version !== version) {
          status = "conflict"
          break
        }
      }
      if (status === "committed") {
        for (const { collection, field, value, id } of plan) {
          if (!field) continue
          const write = await client.query(
            `UPDATE ${collection} SET ${field}=$1,version=version+1 WHERE id=$2`,
            [value, id],
          )
          if (write.rowCount !== 1) throw new Error("Incomplete write")
        }
      }
      await client.query("UPDATE commits SET status=$1 WHERE request_id=$2", [
        status,
        key,
      ])
    }
    const receipt = await client.query(
      "SELECT digest,status FROM commits WHERE request_id=$1",
      [key],
    )
    await client.query("COMMIT")
    const stored = receipt.rows[0]
    return stored.digest === digest ? stored.status : "key-conflict"
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  }
}

export async function postgres(t) {
  const db = await localPostgres()
  t.after(() => db.close())
  await db.apply(schema)
  async function load(id, targetId = "fri") {
    const client = await db.connect()
    const get = async (table, id) =>
      (await client.query(`SELECT * FROM ${table} WHERE id=$1`, [id])).rows[0]
    const booking = (
      await client.query(
        'SELECT id,version,session_id AS "sessionId",member_id AS "memberId" FROM bookings WHERE id=$1',
        [id],
      )
    ).rows[0]
    const source = await get("sessions", booking.sessionId)
    const target = await get("sessions", targetId)
    const member = await get("members", booking.memberId)
    return { booking, source, target, member }
  }
  const data = siteData({
    commit: async (key, changes) => commit(await db.connect(), key, changes),
  })
  return {
    load,
    move: (snapshot, key) => move(data, snapshot, key),
    rows: db.rows,
    exec: (sql) => db.apply([sql]),
  }
}
