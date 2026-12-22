import { WorkerEntrypoint } from "cloudflare:workers"

import { cacheName, lookup } from "./routes.js"

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("./dispatch.js")
    }
  }
}

type Env = {
  ROUTES: R2Bucket
  LOADER: WorkerLoader
  SCRIPTS: Record<string, string>
}

type RuntimeBindings = Partial<Record<"live" | "preview" | "second", Fetcher>>

export class Enquiries extends WorkerEntrypoint<
  RuntimeBindings,
  { runtime?: string }
> {
  async submit(message: string) {
    if (typeof message !== "string") return "invalid"
    const target = this.ctx.props.runtime
    if (target !== "live" && target !== "preview" && target !== "second")
      return "unavailable"
    const runtime = this.env[target]
    if (!runtime) return "unavailable"
    const response = await runtime.fetch("https://runtime.internal/enquiries", {
      method: "POST",
      body: message,
    })
    return response.text()
  }
}

export default {
  async fetch(request, env, ctx) {
    const route = await lookup(
      new URL(request.url).hostname,
      env.ROUTES,
      await caches.open(cacheName),
    )
    if (!route) return new Response(null, { status: 404 })
    const PAKSHI = ctx.exports.Enquiries({ props: { runtime: route.runtime } })
    const worker = env.LOADER.get(route.script, () => ({
      compatibilityDate: "2026-12-01",
      mainModule: "site.js",
      modules: { "site.js": env.SCRIPTS[route.script] },
      globalOutbound: null,
    }))
    return worker.getEntrypoint(undefined, { props: { PAKSHI } }).fetch(request)
  },
} satisfies ExportedHandler<Env>
