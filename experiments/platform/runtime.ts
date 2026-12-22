import { WorkerEntrypoint } from "cloudflare:workers"

type Env = { DB: D1Database }

export class Enquiries extends WorkerEntrypoint<Env> {
  async submit(message: string) {
    if (typeof message !== "string" || !message.trim()) return "invalid"
    await this.env.DB.prepare("INSERT INTO enquiries(message) VALUES (?)")
      .bind(message)
      .run()
    return "received"
  }
}

export default class Runtime extends Enquiries {
  async fetch(request: Request) {
    if (request.method === "POST")
      return new Response(await this.submit(await request.text()))
    const { results } = await this.env.DB.prepare(
      "SELECT message FROM enquiries ORDER BY rowid",
    ).all<{ message: string }>()
    return Response.json(results.map((row) => row.message))
  }
}
