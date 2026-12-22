import { WorkerEntrypoint } from "cloudflare:workers"

export class Forms extends WorkerEntrypoint {
  async fetch(request) {
    if (new URL(request.url).pathname !== "/title")
      return new Response(null, { status: 404 })
    return new Response("Abhyas group bookings")
  }

  async submit(id, message) {
    if (
      typeof id !== "string" ||
      !id ||
      typeof message !== "string" ||
      !message.trim()
    )
      return "invalid"
    const saved = await this.env.DB.prepare(
      "INSERT INTO enquiries (id, message) VALUES (?, ?) ON CONFLICT(id) DO NOTHING RETURNING id",
    )
      .bind(id, message)
      .first()
    if (saved) return "accepted"
    const previous = await this.env.DB.prepare(
      "SELECT message FROM enquiries WHERE id = ?",
    )
      .bind(id)
      .first()
    return previous.message === message ? "accepted" : "conflict"
  }
}

export default {
  async fetch(request, env) {
    if (request.headers.get("Authorization") !== "Bearer " + env.STAFF_TOKEN)
      return new Response(null, { status: 401 })
    const { results } = await env.DB.prepare(
      "SELECT id, message FROM enquiries ORDER BY rowid",
    ).all()
    return Response.json(results)
  },
}
