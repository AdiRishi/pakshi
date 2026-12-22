import { build } from "esbuild"
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"

async function bundle(path, define = {}) {
  const { outputFiles } = await build({
    entryPoints: [path],
    bundle: true,
    format: "esm",
    write: false,
    external: ["cloudflare:*"],
    define,
  })
  return outputFiles[0].text
}

const schema =
  "CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'pending', hours INTEGER)"
const host = await bundle("host.mjs")
const v1 = await bundle("build/booking.js", { PAYMENT_WINDOW_HOURS: "48" })
const v2 = await bundle("build/booking.js", { PAYMENT_WINDOW_HOURS: "24" })

const base = { modules: true, compatibilityDate: "2026-12-01" }

async function createHost(t) {
  const root = await mkdtemp(join(tmpdir(), "pakshi-workflow-"))
  let mf
  t.after(async () => {
    await mf?.dispose()
    await rm(root, { recursive: true, force: true })
  })

  return async (workers) => {
    await mf?.dispose()
    mf = new Miniflare({
      ...convertV4MiniflareOptions({ workers }),
      resourcePersistencePath: root,
    })
    return mf
  }
}

async function managed(t) {
  const restart = await createHost(t)
  async function boot(release) {
    const mf = await restart([
      {
        ...base,
        name: "harness",
        script: "export default {}",
        serviceBindings: {
          LIVE: { name: "runner", props: { scope: "live", release } },
          PREVIEW: { name: "runner", props: { scope: "preview", release } },
        },
      },
      {
        ...base,
        name: "runner",
        script: host,
        r2Buckets: { CODE: "archive" },
        d1Databases: { LIVE: "live", PREVIEW: "preview" },
        workerLoaders: { LOADER: {} },
        workflows: {
          WORKFLOWS: { name: "booking", className: "DynamicWorkflow" },
        },
        workflowExports: { DynamicWorkflow: { name: "booking" } },
      },
    ])
    const code = await mf.getR2Bucket("CODE", "runner")
    const bindings = await mf.getBindings("harness")
    async function connect(scope) {
      const db = await mf.getD1Database(scope.toUpperCase(), "runner")
      await db.exec(schema)
      await code.put(scope + "/" + release, release === "a" ? v1 : v2, {
        onlyIf: { etagDoesNotMatch: "*" },
      })
      const gateway = bindings[scope.toUpperCase()]
      async function get(id) {
        return db
          .prepare("SELECT status,hours FROM requests WHERE id=?")
          .bind(id)
          .first()
      }
      return {
        async request(id) {
          await gateway.start(id)
          await t.waitFor(async () => assert.ok(await get(id)), {
            timeout: 5000,
          })
        },
        async decide(id, status) {
          await db
            .prepare("UPDATE requests SET status=? WHERE id=?")
            .bind(status, id)
            .run()
          await gateway.wake(id)
          await t.waitFor(
            async () => {
              const result = await gateway.status(id)
              assert.equal(result.status, "complete", JSON.stringify(result))
            },
            { timeout: 5000 },
          )
          return get(id)
        },
        get,
      }
    }
    return { live: await connect("live"), preview: await connect("preview") }
  }
  return boot
}

test("a waiting booking keeps the original payment window after restart and deployment", async (t) => {
  const boot = await managed(t)
  const old = await boot("a")
  await old.live.request("one")
  const current = await boot("b")
  await current.live.request("two")
  assert.deepEqual(await current.live.decide("one", "approved"), {
    status: "approved",
    hours: 48,
  })
  assert.deepEqual(await current.live.decide("two", "approved"), {
    status: "approved",
    hours: 24,
  })
})

test("approving a preview does not approve the live booking with the same ID", async (t) => {
  const boot = await managed(t)
  const { live, preview } = await boot("a")
  await Promise.all([live.request("group"), preview.request("group")])
  assert.deepEqual(await preview.decide("group", "approved"), {
    status: "approved",
    hours: 48,
  })
  assert.deepEqual(await live.get("group"), { status: "pending", hours: null })
  assert.deepEqual(await live.decide("group", "cancelled"), {
    status: "cancelled",
    hours: null,
  })
})

test("a staff signal cannot authorise payment for a cancelled booking after an upgrade", async (t) => {
  const boot = await managed(t)
  const before = await boot("a")
  await before.live.request("cancelled")
  const after = await boot("b")
  assert.deepEqual(await after.live.decide("cancelled", "cancelled"), {
    status: "cancelled",
    hours: null,
  })
})

test("standalone deploys the new workflow alongside pending instances of the old one", async (t) => {
  const restart = await createHost(t)
  async function boot(revisions) {
    const versions = Object.entries(revisions)
    const entry = versions
      .map(
        ([key]) =>
          "export {BookingFlow as Booking" + key + '} from "./' + key + '.js"',
      )
      .join("\n")
    const mf = await restart([
      {
        ...base,
        name: "site",
        modules: [
          { type: "ESModule", path: "site.js", contents: entry },
          ...versions.map(([key, contents]) => ({
            type: "ESModule",
            path: key + ".js",
            contents,
          })),
        ],
        serviceBindings: {
          BOOKINGS: {
            name: "runtime",
            entrypoint: "BookingActions",
            props: { scope: "live" },
          },
        },
        workflows: Object.fromEntries(
          versions.map(([key]) => [
            key,
            {
              name: "booking-" + key.toLowerCase(),
              className: "Booking" + key,
            },
          ]),
        ),
        workflowExports: Object.fromEntries(
          versions.map(([key]) => [
            "Booking" + key,
            { name: "booking-" + key.toLowerCase() },
          ]),
        ),
      },
      {
        ...base,
        name: "runtime",
        scriptPath: "actions.mjs",
        d1Databases: { LIVE: "live" },
      },
    ])
    const db = await mf.getD1Database("LIVE", "runtime")
    await db.exec(schema)
    const bindings = await mf.getBindings("site")
    return {
      async start(key, id) {
        await bindings[key].create({ id, params: { bookingId: id } })
        await t.waitFor(
          async () =>
            assert.ok(
              await db
                .prepare("SELECT id FROM requests WHERE id=?")
                .bind(id)
                .first(),
            ),
          { timeout: 5000 },
        )
      },
      async approve(key, id) {
        const run = await bindings[key].get(id)
        await db
          .prepare("UPDATE requests SET status='approved' WHERE id=?")
          .bind(id)
          .run()
        await run.sendEvent({ type: "staff-decision", payload: {} })
        await t.waitFor(
          async () => assert.equal((await run.status()).status, "complete"),
          { timeout: 5000 },
        )
        return db
          .prepare("SELECT hours FROM requests WHERE id=?")
          .bind(id)
          .first("hours")
      },
    }
  }
  const old = await boot({ A: v1 })
  await old.start("A", "one")
  const current = await boot({ A: v1, B: v2 })
  await current.start("B", "two")
  assert.equal(await current.approve("A", "one"), 48)
  assert.equal(await current.approve("B", "two"), 24)
})
