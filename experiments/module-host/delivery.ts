import { RpcTarget, WorkerEntrypoint } from "cloudflare:workers"
import type CourseSite from "./course.js"

export type PaidCheckout = { id: string; customerId: string; offer: string }
export type DeliveryEnv = { DB: D1Database; SITE: Service<CourseSite> }
type Fields = Record<string, string | number>

export class Records extends RpcTarget {
  #db: D1Database

  constructor(db: D1Database) {
    super()
    this.#db = db
  }

  async createIfAbsent(collection: string, id: string, fields: Fields) {
    await this.#db
      .prepare(
        "INSERT INTO records (collection, id, body) VALUES (?, ?, ?) ON CONFLICT(collection, id) DO NOTHING",
      )
      .bind(collection, id, JSON.stringify(fields))
      .run()
  }

  async patch(collection: string, id: string, fields: Fields) {
    await this.#db
      .prepare(
        "UPDATE records SET body = json_patch(body, ?) WHERE collection = ? AND id = ?",
      )
      .bind(JSON.stringify(fields), collection, id)
      .run()
  }

  async list(collection: string) {
    const rows = await this.#db
      .prepare("SELECT body FROM records WHERE collection = ? ORDER BY id")
      .bind(collection)
      .all<{ body: string }>()
    return rows.results.map(({ body }): unknown => JSON.parse(body))
  }
}

const pendingPayments = `SELECT p.id AS id, p.customerId AS customerId, p.offer AS offer
  FROM paid p JOIN deliveries d ON d.id = p.id AND d.kind = 'checkout.paid'
  WHERE d.state = 'pending'`

export default class Delivery<
  Env extends DeliveryEnv = DeliveryEnv,
> extends WorkerEntrypoint<Env> {
  records() {
    return new Records(this.env.DB)
  }

  async recordPaid({ id, customerId, offer }: PaidCheckout) {
    const db = this.env.DB
    await db.batch([
      db
        .prepare(
          "INSERT INTO paid (id, customerId, offer) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
        )
        .bind(id, customerId, offer),
      db
        .prepare(
          "INSERT INTO deliveries (kind, id, due) VALUES ('checkout.paid', ?, ?) ON CONFLICT(kind,id) DO NOTHING",
        )
        .bind(id, Date.now()),
    ])
  }

  async isPaid(id: string) {
    return (
      (await this.env.DB.prepare("SELECT id FROM paid WHERE id = ?")
        .bind(id)
        .first()) !== null
    )
  }

  async pending() {
    const rows = await this.env.DB.prepare(
      `${pendingPayments} ORDER BY p.id`,
    ).all<PaidCheckout>()
    return rows.results
  }

  async deliver(id: string) {
    const checkout = await this.env.DB.prepare(
      `${pendingPayments} AND p.id = ?`,
    )
      .bind(id)
      .first<PaidCheckout>()
    if (!checkout) return
    await this.env.SITE.checkoutPaid(checkout, this.records())
    await this.finish("checkout.paid", id)
  }

  protected async finish(kind: string, id: string) {
    await this.env.DB.prepare(
      "UPDATE deliveries SET state = 'done' WHERE kind = ? AND id = ?",
    )
      .bind(kind, id)
      .run()
  }
}
