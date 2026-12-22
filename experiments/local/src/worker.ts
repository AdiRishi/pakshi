import start from "@tanstack/react-start/server-entry"

interface SiteBindings {
  PAKSHI: {
    submit(
      id: string,
      message: string,
    ): Promise<"accepted" | "conflict" | "invalid">
  }
}

export default {
  async fetch(request: Request, env: SiteBindings) {
    if (new URL(request.url).pathname !== "/enquiries")
      return start.fetch(request)
    if (request.method !== "POST") return new Response(null, { status: 405 })

    const message = (await request.formData()).get("message")
    if (typeof message !== "string") return new Response(null, { status: 400 })

    const id = request.headers.get("Idempotency-Key") ?? crypto.randomUUID()
    const result = await env.PAKSHI.submit(id, message)
    if (result === "invalid") return new Response(null, { status: 400 })
    if (result === "conflict") return new Response(null, { status: 409 })
    return Response.json({ id })
  },
}
