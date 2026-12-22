type Published = {
  state: "published"
  generation: number
  environment: string
  runtime: string
  script: string
  expiresAt: number | null
}

type Route = Published | { state: "disabled"; generation: number }
type Entry = { route: Published; validUntil: number }

const lifetimeSeconds = 30
export const cacheName = "pakshi-routes-v1"

export function cacheKey(host: string) {
  return `https://${host}/.pakshi/route`
}

export async function lookup(
  host: string,
  routes: Pick<R2Bucket, "get">,
  cache: Cache,
  now = Date.now,
) {
  const key = cacheKey(host)
  const cached = await cache.match(key)
  if (cached) {
    const { route, validUntil } = await cached.json<Entry>()
    const time = now()
    if (route.expiresAt !== null && time >= route.expiresAt) return null
    if (time < validUntil) return route
  }

  const validUntil = now() + lifetimeSeconds * 1000
  const object = await routes.get(host)
  if (!object) return null
  const route = await object.json<Route>()
  if (route.state === "disabled") return null
  if (route.expiresAt !== null && now() >= route.expiresAt) return null
  await cache.put(
    key,
    Response.json(
      { route, validUntil },
      {
        headers: {
          "Cache-Control": `public, max-age=${lifetimeSeconds}`,
          "Cache-Tag": `route-${host}`,
        },
      },
    ),
  )
  if (now() >= validUntil) throw new Error("Route lookup timed out")
  if (route.expiresAt !== null && now() >= route.expiresAt) return null
  return route
}

export async function prepareRelease(
  routes: R2Bucket,
  releases: D1Database,
  host: string,
  release: string,
) {
  const current = await routes.get(host)
  if (!current) return null
  const route = await current.json<Route>()
  if (route.state === "disabled") return null
  const script = await releases
    .prepare(
      "SELECT script FROM releases WHERE environment = ? AND id = ? AND ready = 1",
    )
    .bind(route.environment, release)
    .first<string>("script")
  if (!script) return null
  const generation = route.generation + 1
  const next = JSON.stringify({ ...route, script, generation })
  return async () => {
    const written = await routes.put(host, next, {
      onlyIf: { etagMatches: current.etag },
    })
    return written ? generation : "blocked"
  }
}
