import Delivery, { type DeliveryEnv, type PaidCheckout } from "./delivery.js"

export type Wake = { target: "ABHYAS" | "SCHOOL" }
type Env = DeliveryEnv & { JOBS: Queue<Wake>; TARGET: Wake["target"] }

export default class Jobs extends Delivery<Env> {
  async paid(checkout: PaidCheckout) {
    await this.recordPaid(checkout)
    await this.notify()
  }

  async scheduleReport(occurrence: number) {
    await this.env.DB.prepare(
      "INSERT INTO deliveries (kind,id,due) VALUES ('weekly',?,?) ON CONFLICT(kind,id) DO NOTHING",
    )
      .bind(new Date(occurrence).toISOString(), Date.now())
      .run()
    await this.notify()
  }

  async notify() {
    const now = Date.now()
    const claimed = await this.env.DB.prepare(
      `INSERT INTO wake (slot, expires)
       SELECT 1, ? WHERE EXISTS (SELECT 1 FROM deliveries WHERE state='pending' AND due <= ?)
       ON CONFLICT(slot) DO UPDATE SET token=NULL, expires=excluded.expires
       WHERE wake.expires <= ? RETURNING slot`,
    )
      .bind(now + 60_000, now, now)
      .first()
    if (claimed) await this.env.JOBS.send({ target: this.env.TARGET })
  }

  async runBatch(now = Date.now()) {
    const token = crypto.randomUUID()
    const db = this.env.DB
    const claim = await db
      .prepare(
        "UPDATE wake SET token=?, expires=? WHERE slot=1 AND (token IS NULL OR expires<=?) RETURNING slot",
      )
      .bind(token, now + 60_000, now)
      .first()
    if (!claim) return
    const { results } = await db
      .prepare(
        "SELECT kind,id FROM deliveries WHERE state='pending' AND due<=? ORDER BY due,id LIMIT 2",
      )
      .bind(now)
      .all<{ kind: "weekly" | "checkout.paid"; id: string }>()
    for (const { kind, id } of results) {
      try {
        if (kind === "weekly") {
          await this.env.SITE.weeklyReport(id, this.records())
          await this.finish(kind, id)
        } else {
          await this.deliver(id)
        }
      } catch {
        await db
          .prepare(
            `UPDATE deliveries SET attempts=attempts+1, due=?,
           state=CASE WHEN attempts>=2 THEN 'failed' ELSE 'pending' END
           WHERE kind=? AND id=? AND state='pending' AND EXISTS(SELECT 1 FROM wake WHERE token=?)`,
          )
          .bind(Date.now() + 60_000, kind, id, token)
          .run()
      }
    }
    await db.prepare("DELETE FROM wake WHERE token=?").bind(token).run()
    await this.notify()
  }
}
