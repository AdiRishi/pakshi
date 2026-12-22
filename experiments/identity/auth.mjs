import { betterAuth } from "better-auth"
import { options } from "./options.mjs"

export async function identify(request, env) {
  const { origin, pathname } = new URL(request.url)
  const host = env.DIRECTORIES.find((host) => host.origin === origin)
  if (!host) return new Response(null, { status: 404 })
  const auth = betterAuth({
    ...options(host.directory, async ({ email, otp }) => {
      await env.MAIL.fetch("https://test-mail.invalid/", {
        method: "POST",
        body: JSON.stringify({ email, otp, origin }),
      })
    }),
    database: env.DB,
    baseURL: host.origin,
    secret: host.secret,
    telemetry: { enabled: false },
  })
  if (pathname.startsWith("/api/auth/")) return auth.handler(request)
  const identity = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  })
  if (request.method === "GET" && pathname === "/me") {
    return identity
      ? Response.json({ id: identity.user.id })
      : new Response(null, { status: 401 })
  }
  return { host, auth, identity, pathname }
}

export default {
  async fetch(request, env) {
    const result = await identify(request, env)
    return result instanceof Response
      ? result
      : new Response(null, { status: 404 })
  },
}
