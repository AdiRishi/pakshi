import { start } from "./checkout.mjs"
import { identify } from "./auth.mjs"
import { checkRecording, openReport, inspectReport } from "./support.mjs"
import {
  createProject,
  checkDeployment,
  offerProject,
  acceptProject,
} from "./projects.mjs"
export { Reports } from "./support.mjs"

export default {
  async fetch(request, env) {
    const result = await identify(request, env)
    if (result instanceof Response) return result
    const { host, auth, identity, pathname } = result
    if (request.method === "POST") {
      if (request.headers.get("origin") !== host.origin)
        return new Response(null, { status: 403 })
      if (host.directory === "customer" && pathname === "/checkout")
        return start(env, identity, request)
      if (!identity) return new Response(null, { status: 401 })
      if (host.directory === "cloud") {
        const offer = pathname.match(
          /^\/projects\/([a-z0-9-]+)\/transfer$/,
        )?.[1]
        if (offer) return offerProject(env.DB, identity.user.id, offer)
        if (pathname === "/claim")
          return acceptProject(env.DB, identity.user.id, await request.json())
        const creation = pathname.match(
          /^\/(?:organizations\/([a-z0-9-]+)\/)?projects$/,
        )
        if (creation)
          return createProject(env.DB, creation[1], identity.user.id)
      }
      if (
        host.directory === "customer" &&
        pathname === "/recordings/yoga/report"
      )
        return openReport(env.DB, identity.user.id, await request.json())
      if (host.directory !== "customer" && pathname === "/support/inspect")
        return inspectReport(
          env,
          host.directory,
          identity.user.id,
          await request.json(),
        )
      return new Response(null, { status: 404 })
    }
    if (request.method !== "GET") return new Response(null, { status: 405 })
    if (!identity) return new Response(null, { status: 401 })
    const user = identity.user.id
    if (host.directory === "customer") {
      if (pathname !== "/recordings/yoga")
        return new Response(null, { status: 404 })
      const grant = await checkRecording(env.DB, user)
      return new Response(null, { status: grant ? 200 : 403 })
    }
    const target = pathname.match(
      /^\/projects\/([a-z0-9-]+)\/can-(deploy|preview)$/,
    )
    if (host.directory === "cloud" && target)
      return checkDeployment(
        env.DB,
        auth,
        request.headers,
        user,
        target[1],
        target[2] === "preview",
      )
    const site = pathname.match(/^\/studio\/([a-z]+)\/courses$/)?.[1]
    if (!site) return new Response(null, { status: 404 })
    const staffId = await env.DB.prepare(
      "SELECT staff_id FROM site_editors WHERE site_id=? AND user_id=?",
    )
      .bind(site, user)
      .first("staff_id")
    const handler = new Map([
      ["abhyas", env.ABHYAS],
      ["other", env.OTHER],
    ]).get(site)
    if (!staffId || !handler) return new Response(null, { status: 403 })
    const report = await handler.readCourses({ staffId })
    return new Response(report, {
      headers: { "content-type": "application/json" },
    })
  },
}
