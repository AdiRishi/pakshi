import { WorkerEntrypoint } from "cloudflare:workers"
import { prepare } from "./plan.mjs"

export default class Runtime extends WorkerEntrypoint {
  async load(bookingId, targetId) {
    const db = this.env.DB.withSession("first-primary")
    const booking = await db
      .prepare(
        "SELECT id,version,session_id AS sessionId,member_id AS memberId FROM bookings WHERE id=?",
      )
      .bind(bookingId)
      .first()
    const [source, target, member] = await db.batch([
      db.prepare("SELECT * FROM sessions WHERE id=?").bind(booking.sessionId),
      db.prepare("SELECT * FROM sessions WHERE id=?").bind(targetId),
      db.prepare("SELECT * FROM members WHERE id=?").bind(booking.memberId),
    ])
    return {
      booking,
      source: source.results[0],
      target: target.results[0],
      member: member.results[0],
    }
  }

  async commit(key, changes) {
    const { plan, digest } = await prepare(key, changes)
    const db = this.env.DB
    const match = plan
      .map(
        ({ collection }) =>
          `EXISTS (SELECT 1 FROM ${collection} WHERE id=? AND version=?)`,
      )
      .join(" AND ")
    const before = plan.flatMap((r) => [r.id, r.version])
    const after = plan.flatMap((r) => [
      r.id,
      r.field ? r.version + 1 : r.version,
    ])
    const begin = db
      .prepare(
        `INSERT INTO commits VALUES (?,?,
      CASE WHEN ${match} THEN 'pending' ELSE 'conflict' END)
      ON CONFLICT(request_id) DO NOTHING`,
      )
      .bind(key, digest, ...before)
    const writes = plan
      .filter((r) => r.field)
      .map(({ collection, id, version, field, value }) =>
        db
          .prepare(
            `UPDATE ${collection} SET ${field}=?,version=version+1
        WHERE id=? AND version=? AND EXISTS (
          SELECT 1 FROM commits WHERE request_id=? AND status='pending'
        )`,
          )
          .bind(value, id, version, key),
      )
    // The receipt constraint aborts the batch if a write silently skipped a row.
    const finish = db
      .prepare(
        `UPDATE commits SET status=
      CASE WHEN ${match} THEN 'committed' ELSE 'incomplete' END
      WHERE request_id=? AND status='pending'`,
      )
      .bind(...after, key)
    const read = db
      .prepare("SELECT digest,status FROM commits WHERE request_id=?")
      .bind(key)
    const results = await db.batch([begin, ...writes, finish, read])
    const stored = results.at(-1).results[0]
    return stored.digest === digest ? stored.status : "key-conflict"
  }
}
