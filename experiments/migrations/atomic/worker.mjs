import { DurableObject } from "cloudflare:workers"
import { schema, decision, summary, result } from "./seats.mjs"

const readClass = "SELECT remaining,version FROM classes WHERE id = ?"
const insert = "INSERT INTO decisions VALUES (?,?,?,?,?,?)"
const change =
  "UPDATE classes SET remaining = ?, version = version + 1 WHERE id = ?"

export class Coordinator extends DurableObject {
  rendezvous = Promise.withResolvers()
  waiting = 0

  // This control forces two requests to finish the external read before either writes.
  async unguarded(request) {
    return this.writeD1(request, true)
  }

  locked(request) {
    return this.ctx.blockConcurrencyWhile(() => this.writeD1(request, false))
  }

  async writeD1(request, meet) {
    const { classId, key, student, quantity } = request
    const db = this.env.DB
    const prior = await db.prepare(decision).bind(classId, key).first()
    if (prior) return result(prior, request)
    const { remaining, version } = await db
      .prepare(readClass)
      .bind(classId)
      .first()
    if (meet) {
      if (++this.waiting === 2) this.rendezvous.resolve()
      await this.rendezvous.promise
    }
    const outcome = remaining >= quantity ? "reserved" : "full"
    await db
      .prepare(insert)
      .bind(classId, key, student, quantity, outcome, version)
      .run()
    if (outcome === "reserved")
      await db
        .prepare(change)
        .bind(remaining - quantity, classId)
        .run()
    return outcome
  }

  init(id, seats) {
    const sql = this.ctx.storage.sql
    for (const statement of schema) sql.exec(statement)
    sql.exec("INSERT INTO classes(id,remaining) VALUES(?,?)", id, seats)
  }

  reserve(request, interrupt = false) {
    const { classId, key, student, quantity } = request
    const sql = this.ctx.storage.sql
    return this.ctx.storage.transactionSync(() => {
      const [prior] = sql.exec(decision, classId, key).toArray()
      if (prior) return result(prior, request)
      const { remaining, version } = sql.exec(readClass, classId).one()
      const outcome = remaining >= quantity ? "reserved" : "full"
      sql.exec(insert, classId, key, student, quantity, outcome, version)
      if (interrupt) throw new Error("simulated interruption")
      if (outcome === "reserved")
        sql.exec(change, remaining - quantity, classId)
      return outcome
    })
  }

  counts(id) {
    return JSON.stringify(this.ctx.storage.sql.exec(summary, id).one())
  }
}

export default {
  fetch() {
    return new Response(null, { status: 404 })
  },
}
