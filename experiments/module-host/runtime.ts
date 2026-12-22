import { RpcTarget, WorkerEntrypoint } from "cloudflare:workers"
import type Site from "./site.js"

type Runtime = {
  DB: D1Database
  SITE: Service<Site>
  NOTIFY?: string
}

export class ContactForm extends RpcTarget {
  #db: D1Database
  #recipient: string | null

  constructor(env: Runtime) {
    super()
    this.#db = env.DB
    this.#recipient = env.NOTIFY ?? null
  }

  async submit(id: string, message: string) {
    if (
      typeof id !== "string" ||
      !id ||
      typeof message !== "string" ||
      !message.trim()
    ) {
      return "invalid"
    }
    const inserted = await this.#db
      .prepare(
        "INSERT INTO submissions (id, message, pending_delivery) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING RETURNING id",
      )
      .bind(id, message, this.#recipient)
      .first()
    if (inserted) return "accepted"
    const existing = await this.#db
      .prepare("SELECT message FROM submissions WHERE id = ?")
      .bind(id)
      .first<{ message: string }>()
    return existing?.message === message ? "accepted" : "conflict"
  }
}

export default class RuntimeWorker extends WorkerEntrypoint<Runtime> {
  async fetch(request: Request) {
    const result = await this.env.SITE.receive(
      request.headers.get("Idempotency-Key") ?? "",
      await request.text(),
      new ContactForm(this.env),
    )
    return Response.json(result)
  }
}

// Only the test harness has a binding to this entrypoint.
export class StaffInbox extends WorkerEntrypoint<Runtime> {
  async list() {
    const rows = await this.env.DB.prepare(
      "SELECT message, pending_delivery FROM submissions ORDER BY rowid",
    ).all()
    return rows.results
  }
}

export { Actions } from "./actions.js"
