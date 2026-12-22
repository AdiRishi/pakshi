import { WorkerEntrypoint } from "cloudflare:workers"
import type Site from "./site.js"

type Rule = { action: string; collection: string; field: string } & (
  { kind: "readOwn" } | { kind: "chooseOnce"; role: string; choices: string }
)
type Env = { DB: D1Database; SITE: Service<Site>; RULES: readonly Rule[] }
type Caller =
  | { origin: "site"; id: string }
  | { origin: "studio"; id: string; role: string }

// Only the harness supplies the verified caller. The Site Worker has no binding here.
export class Actions extends WorkerEntrypoint<Env> {
  async run(caller: Caller, action: string, id: string, choice?: string) {
    const rule = this.env.RULES.find((r) => r.action === action)
    if (!rule) return "forbidden"

    const field = "$." + rule.field
    if (rule.kind === "readOwn") {
      if (caller.origin !== "site") return "forbidden"
      const row = await this.env.DB.prepare(
        `SELECT body -> ? AS value FROM records
         WHERE collection = ? AND id = ? AND owner = ?`,
      )
        .bind(field, rule.collection, id, caller.id)
        .first<{ value: string | null }>()
      return row ? this.env.SITE.compute(action, row.value) : null
    }

    if (caller.origin !== "studio" || caller.role !== rule.role)
      return "forbidden"
    if (typeof choice !== "string") return "invalid"

    const changed = await this.env.DB.prepare(
      `UPDATE records SET body = json_set(body, ?, ?)
       WHERE collection = ? AND id = ? AND json_type(body, ?) IS NULL
       AND EXISTS (SELECT 1 FROM json_each(body, ?) WHERE type = 'text' AND value = ?)
       RETURNING id`,
    )
      .bind(
        field,
        choice,
        rule.collection,
        id,
        field,
        "$." + rule.choices,
        choice,
      )
      .first()
    return changed ? "saved" : "conflict"
  }
}
