import { WorkerEntrypoint } from "cloudflare:workers"
function database(env, scope) {
  if (scope === "live") return env.LIVE
  if (scope === "preview") return env.PREVIEW
  throw new Error("Unknown environment")
}

export class BookingActions extends WorkerEntrypoint {
  async requestReview(id) {
    await database(this.env, this.ctx.props.scope)
      .prepare("INSERT INTO requests(id) VALUES(?) ON CONFLICT(id) DO NOTHING")
      .bind(id)
      .run()
  }

  async offerIfApproved(id, hours) {
    const row = await database(this.env, this.ctx.props.scope)
      .prepare(
        `UPDATE requests SET hours=coalesce(hours,?) WHERE id=? AND status='approved' RETURNING hours`,
      )
      .bind(hours, id)
      .first()
    return row ? "offered" : "closed"
  }
}
