import { WorkerEntrypoint } from "cloudflare:workers"

type Env = { DB: D1Database }
type Caller = { session: string }

export class Notifications extends WorkerEntrypoint<Env, Caller> {
  async getState(id: string) {
    const scope = "notifications.read"
    const row = await this.env.DB.prepare(
      `SELECT n.state AS state, n.revision AS revision
       FROM effective_permissions p LEFT JOIN notifications n ON n.id=?
       WHERE p.session=? AND p.scope=?`,
    )
      .bind(id, this.ctx.props.session, scope)
      .first<
        { state: string; revision: number } | { state: null; revision: null }
      >()
    if (!row) return { error: "forbidden", scope }
    return row.state === null ? null : row
  }

  async retry(id: string, revision: number) {
    const scope = "notifications.retry"
    const [grant, result] = await this.env.DB.batch([
      this.env.DB.prepare(
        "SELECT actor FROM effective_permissions WHERE session=? AND scope=?",
      ).bind(this.ctx.props.session, scope),
      this.env.DB.prepare(
        `UPDATE notifications SET state='queued', revision=revision+1,
         queued_by=permissions.actor, queued_at=unixepoch()
         FROM effective_permissions permissions
         WHERE permissions.session=? AND permissions.scope=?
         AND notifications.id=? AND revision=? AND state='failed'`,
      ).bind(this.ctx.props.session, scope, id, revision),
    ])
    if (grant.results.length === 0) return { error: "forbidden", scope }
    return result.meta.changes ? "queued" : "blocked"
  }
}
