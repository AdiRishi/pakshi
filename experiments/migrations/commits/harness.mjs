import { siteData, move } from "../build/commits/site.js"

// Test-only transport. The driver holds each server snapshot while another editor writes.
export default {
  async fetch(request, env) {
    const input = await request.json()
    if (input.action === "load") {
      return Response.json(await env.RUNTIME.load(input.booking, input.target))
    }
    const data = siteData(env.RUNTIME)
    if (input.action === "assign") {
      const batch = data.batch()
      batch.bookings.update(input.booking, { sessionId: input.target })
      return Response.json(await batch.commit(input.key))
    }
    return Response.json(await move(data, input.snapshot, input.key))
  },
}
