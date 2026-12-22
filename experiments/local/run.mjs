import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { Miniflare } from "miniflare"
import { createServer, preview } from "vite"

const { values } = parseArgs({
  options: { built: { type: "boolean" }, fresh: { type: "boolean" } },
})
const session = mkdtempSync(join(tmpdir(), "pakshi-local-"))
// Miniflare exits synchronously on SIGINT, before an async finally can run.
process.once("exit", () => rmSync(session, { recursive: true, force: true }))
const storage = values.fresh ? join(session, "data") : resolve(".pakshi/data")
process.env.CLOUDFLARE_DEV_REGISTRY_PATH = join(session, "registry")
const token = crypto.randomUUID()
const stop = Promise.withResolvers()
process.once("disconnect", stop.resolve)

const host = "127.0.0.1"
const runtime = new Miniflare({
  port: 0,
  host,
  cf: false,
  resourcePersistencePath: storage,
  enableDevRegistry: true,
  workers: [
    {
      config: {
        name: "pakshi-runtime",
        compatibilityDate: "2026-12-01",
        manifest: {
          mainModule: "runtime.mjs",
          modulesRoot: process.cwd(),
          modules: {
            "runtime.mjs": {
              type: "esm",
              contents: readFileSync("runtime.mjs", "utf8"),
            },
          },
        },
        env: {
          DB: { type: "d1", id: "site" },
          STAFF_TOKEN: { type: "text", value: token },
        },
      },
    },
  ],
})

let server
try {
  const staff = await runtime.ready
  const db = await runtime.getD1Database("DB")
  await db.exec(
    "CREATE TABLE IF NOT EXISTS enquiries(id TEXT PRIMARY KEY, message TEXT NOT NULL)",
  )

  const listen = { host, port: 0 }
  if (values.built) {
    server = await preview({ preview: listen })
  } else {
    server = await createServer({ server: listen })
    await server.listen()
  }

  const site = server.resolvedUrls.local[0]
  const page = await fetch(site)
  if (
    !page.ok ||
    !(await page.text()).includes("<h1>Abhyas group bookings</h1>")
  )
    throw new Error("The site failed to load its form through the Runtime")
  const authorization = "Bearer " + token
  const inbox = await fetch(staff, { headers: { authorization } })
  if (!inbox.ok || !Array.isArray(await inbox.json()))
    throw new Error("The staff inbox is unavailable")
  const headerFile = join(session, "staff-header")
  writeFileSync(headerFile, "Authorization: " + authorization, { mode: 0o600 })
  const ready = { site, staff: staff.href, headerFile }
  if (process.send) process.send(ready)
  else console.log(JSON.stringify(ready))
  await stop.promise
} finally {
  await server?.close()
  await runtime.dispose()
}
