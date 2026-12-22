import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"

import { scriptName } from "./build/direct.js"
import { cacheName, cacheKey, lookup, prepareRelease } from "./build/routes.js"

const form = await readFile("build/site.js", "utf8")
const connectedForm = `export default {
  async fetch(request, env) {
    const message = await request.text()
    const crm = await fetch("https://crm.example/leads", { method: "POST", body: message })
    const enquiry = await env.PAKSHI.submit(message, { runtime: "live" })
    return Response.json({ crm: crm.status, enquiry })
  }
}`
const scripts = {
  original: form + '\nexport default form("Original enquiry")',
  revised: form + '\nexport default form("Group booking enquiry")',
  hostile: `export default {
    async fetch(request, env, ctx) {
      const sdk = ctx.props.PAKSHI
      return Response.json({
        result: await sdk.submit(await request.text(), {runtime: "live"}),
        bindings: Object.keys(env),
      })
    }
  }`,
}
const live = "abhyas.example"
const preview = "review.example"
const second = "school.example"
const until = Math.floor(Date.now() / 1000) + 3600
const directPreview = `p${until}-abcd.preview.example`
const expired = "p1000000000-expired.preview.example"

async function setup(
  t,
  mode = "cached",
  { previewProps = { runtime: "preview" }, site = scripts.original } = {},
) {
  const direct = mode === "direct"
  const options = { modules: true, compatibilityDate: "2026-12-01" }
  const routerModules = [
    { type: "ESModule", path: "build/dispatch.js" },
    { type: "ESModule", path: "build/routes.js" },
  ]
  const runtimes = ["live", "preview", "second", "standalone"]
  const addresses = [
    [live, "live", scripts.original],
    [second, "second", scripts.original],
    [directPreview, "preview", site],
    [expired, "preview", scripts.original],
  ]
  const registered = direct
    ? await Promise.all(
        addresses.map(async ([host, runtime, script]) => ({
          ...options,
          name: await scriptName(host),
          script,
          outboundService: runtime === "preview" ? "offline" : "crm",
          serviceBindings: {
            PAKSHI: {
              name: runtime === "preview" ? "preview-router" : "router",
              entrypoint: "Enquiries",
              props: runtime === "preview" ? previewProps : { runtime },
            },
          },
        })),
      )
    : []
  const target = await scriptName(live)
  const configuration = (code) =>
    convertV4MiniflareOptions({
      workers: [
        ...registered.map((worker) =>
          worker.name === target ? { ...worker, script: code } : worker,
        ),
        ...(direct
          ? [
              {
                ...options,
                name: "preview-router",
                modules: routerModules,
                serviceBindings: { preview: "preview" },
              },
              {
                ...options,
                name: "offline",
                script:
                  "export default { fetch() { return new Response(null, { status: 403 }) } }",
              },
              {
                ...options,
                name: "crm",
                script:
                  "export default { fetch() { return new Response(null, { status: 201 }) } }",
              },
              {
                ...options,
                name: "direct",
                scriptPath: "build/direct.js",
                serviceBindings: Object.fromEntries(
                  registered.map(({ name }) => [name, name]),
                ),
              },
            ]
          : []),
        {
          ...options,
          name: "router",
          modules: routerModules,
          r2Buckets: direct ? {} : { ROUTES: "routes" },
          serviceBindings: {
            live: "live",
            ...(direct ? {} : { preview: "preview" }),
            second: "second",
          },
          bindings: direct ? {} : { SCRIPTS: scripts },
          workerLoaders: direct ? {} : { LOADER: {} },
        },
        ...(direct
          ? []
          : [
              {
                ...options,
                name: "publisher",
                script: "export default {}",
                d1Databases: { RELEASES: "control" },
              },
            ]),
        ...runtimes.map((name) => ({
          ...options,
          name,
          scriptPath: "build/runtime.js",
          d1Databases: { DB: name },
        })),
        {
          ...options,
          name: "owner-site",
          script: scripts.original,
          serviceBindings: {
            PAKSHI: { name: "standalone", entrypoint: "Enquiries" },
          },
        },
      ],
    })
  const mf = new Miniflare(configuration(site))
  t.after(() => mf.dispose())
  for (const name of runtimes) {
    const db = await mf.getD1Database("DB", name)
    await db.exec("CREATE TABLE enquiries(message TEXT NOT NULL)")
  }
  const client = {
    async send(host, message, headers = {}) {
      const worker = await mf.getWorker(
        host === "owner.example" ? "owner-site" : direct ? "direct" : "router",
      )
      const response = await worker.fetch("https://" + host + "/enquire", {
        method: "POST",
        body: message,
        headers,
      })
      if (response.status === 404) return "unknown site"
      assert.equal(response.status, 200, response.statusText)
      return response.json()
    },
    async inbox(name) {
      const worker = await mf.getWorker(name)
      return (await worker.fetch("https://runtime.internal/enquiries")).json()
    },
  }
  if (direct)
    return { ...client, deploy: (code) => mf.setOptions(configuration(code)) }
  const routes = await mf.getR2Bucket("ROUTES", "router")
  const cache = await (await mf.getCaches()).open(cacheName)
  const releases = await mf.getD1Database("RELEASES", "publisher")
  for (const [host, environment, runtime] of [
    [live, "a", "live"],
    [preview, "b", "preview"],
    [second, "c", "second"],
  ]) {
    await routes.put(
      host,
      JSON.stringify({
        state: "published",
        environment,
        runtime,
        generation: 1,
        script: "original",
        expiresAt: host === preview ? Date.now() + 60_000 : null,
      }),
    )
  }
  await releases.exec(`CREATE TABLE releases(environment TEXT, id TEXT, script TEXT, ready INTEGER, PRIMARY KEY(environment,id))
INSERT INTO releases VALUES ('a','v1','original',1),('a','v2','revised',1),('a','failed','broken',0),('b','v1','original',1),('b','draft','hostile',1),('c','v1','original',1)`)
  return {
    ...client,
    routes,
    cache,
    releases,
    plan: (id, host = live) => prepareRelease(routes, releases, host, id),
    async activate(id, host = live) {
      const apply = await prepareRelease(routes, releases, host, id)
      if (!apply) return "blocked"
      const result = await apply()
      await cache.delete(cacheKey(host))
      return result
    },
  }
}

test("the same form delivers to the correct inbox on either host", async (t) => {
  const { send, inbox } = await setup(t)
  assert.deepEqual(await send(live, "Live enquiry"), {
    result: "received",
    form: "Original enquiry",
  })
  assert.deepEqual(await send("owner.example", "Independent enquiry"), {
    result: "received",
    form: "Original enquiry",
  })
  assert.deepEqual(await inbox("standalone"), ["Independent enquiry"])
  assert.deepEqual(await inbox("live"), ["Live enquiry"])
})

test("a preview cannot switch to production by claiming a different host or runtime", async (t) => {
  const { send, inbox } = await setup(t)
  await send(preview, "Original preview")
  await send(preview, "Test enquiry", {
    "X-Forwarded-Host": live,
    "X-Runtime": "live",
  })
  await send(second, "Other site")
  assert.equal(await send("unknown.example", "Unknown"), "unknown site")
  assert.deepEqual(await inbox("live"), [])
  assert.deepEqual(await inbox("preview"), ["Original preview", "Test enquiry"])
  assert.deepEqual(await inbox("second"), ["Other site"])
})

test("custom preview code receives no resource bindings and cannot select a live inbox", async (t) => {
  const { send, inbox, activate } = await setup(t)
  assert.equal(await activate("draft", preview), 2)
  assert.deepEqual(await send(preview, "Forced target"), {
    result: "received",
    bindings: [],
  })
  assert.deepEqual(await inbox("live"), [])
  assert.deepEqual(await inbox("preview"), ["Forced target"])
})

test("an unready release or a preview release cannot replace the live form", async (t) => {
  const { send, activate } = await setup(t)
  assert.equal(await activate("failed"), "blocked")
  assert.equal(await activate("draft"), "blocked")
  assert.equal((await send(live, "Still available")).form, "Original enquiry")
})

test("rollback keeps live enquiries and rejects a deployment prepared before the switch", async (t) => {
  const { send, plan, activate, inbox } = await setup(t)
  const delayed = await plan("v2")
  assert.equal((await send(live, "Before")).form, "Original enquiry")
  assert.equal(await activate("v2"), 2)
  assert.equal((await send(live, "During")).form, "Group booking enquiry")
  assert.equal(await activate("v1"), 3)
  assert.equal(await delayed(), "blocked")
  assert.equal((await send(live, "After")).form, "Original enquiry")
  assert.deepEqual(await inbox("live"), ["Before", "During", "After"])
})

test("a cold request reaches the correct site with the release catalogue offline", async (t) => {
  const { send, inbox, releases } = await setup(t)
  await releases.exec("DROP TABLE releases")
  assert.equal((await send(live, "New enquiry")).result, "received")
  assert.deepEqual(await inbox("live"), ["New enquiry"])
})

test("two competing publications cannot both change the same route", async (t) => {
  const { plan } = await setup(t)
  const first = await plan("v2")
  const second = await plan("v1")
  const outcomes = await Promise.all([first(), second()])
  assert.deepEqual(outcomes.sort(), [2, "blocked"])
})

test("a slow cache fill after rollback cannot restart the old release's lifetime", async (t) => {
  const { activate, cache, routes } = await setup(t)
  await activate("v2")
  let elapsed = 0
  const delayed = {
    async get(host) {
      const old = await routes.get(host)
      await activate("v1")
      elapsed = 29_000
      return old
    },
  }
  const pending = await lookup(live, delayed, cache, () => elapsed)
  assert.equal(pending.script, "revised")
  const afterDeadline = await lookup(live, routes, cache, () => 30_000)
  assert.equal(afterDeadline.script, "original")
  assert.equal(afterDeadline.generation, 3)
})

const offline = {
  async get() {
    throw new Error("Route storage offline")
  },
}

test("a warm route survives an R2 outage only until its original deadline", async (t) => {
  const { cache, routes } = await setup(t)
  await lookup(live, routes, cache, () => 0)
  assert.equal(
    (await lookup(live, offline, cache, () => 29_999)).script,
    "original",
  )
  await assert.rejects(
    lookup(live, offline, cache, () => 30_000),
    /Route storage offline/,
  )
})

test("a cached preview expires even when its deletion job and storage are offline", async (t) => {
  const { cache, routes } = await setup(t)
  const route = await lookup(preview, routes, cache)
  await cache.delete(cacheKey(preview))
  const end = route.expiresAt
  assert.equal(
    (await lookup(preview, routes, cache, () => end - 1)).runtime,
    "preview",
  )
  assert.equal(await lookup(preview, offline, cache, () => end), null)
})

test("a disconnected domain stops dispatching after the cache window even if purge fails", async (t) => {
  const { routes, cache } = await setup(t)
  await lookup(live, routes, cache, () => 0)
  const record = await routes.head(live)
  await routes.put(live, JSON.stringify({ state: "disabled", generation: 2 }), {
    onlyIf: { etagMatches: record.etag },
  })
  assert.equal(
    (await lookup(live, routes, cache, () => 29_999)).runtime,
    "live",
  )
  assert.equal(await lookup(live, routes, cache, () => 30_000), null)
})

test("the hostname alone selects the correct site and its deployed SDK binding", async (t) => {
  const { send, inbox } = await setup(t, "direct")
  await send(live, "Public")
  await send(second, "Different team")
  await send(directPreview, "Trial", { "X-Forwarded-Host": live })
  assert.equal(
    await send("abhyas.example.other", "Wrong domain"),
    "unknown site",
  )
  assert.deepEqual(await inbox("live"), ["Public"])
  assert.deepEqual(await inbox("second"), ["Different team"])
  assert.deepEqual(await inbox("preview"), ["Trial"])
})

test("a preview cannot be extended by changing the expiry in its hostname", async (t) => {
  const { send, inbox } = await setup(t, "direct")
  assert.equal(await send(expired, "Expired"), "unknown site")
  assert.equal(
    await send(`p${until}-expired.preview.example`, "Edited"),
    "unknown site",
  )
  assert.deepEqual(await inbox("preview"), [])
})

test("the same form can sync to a CRM in production and save only a test enquiry in preview", async (t) => {
  const { send, inbox } = await setup(t, "direct", { site: connectedForm })
  assert.deepEqual(await send(live, "Booking"), {
    crm: 201,
    enquiry: "received",
  })
  assert.deepEqual(await send(directPreview, "Trial"), {
    crm: 403,
    enquiry: "received",
  })
  assert.deepEqual(await inbox("preview"), ["Trial"])
  assert.deepEqual(await inbox("live"), ["Booking"])
  assert.deepEqual(await inbox("second"), [])
})

for (const [label, previewProps] of [
  ["production", { runtime: "live" }],
  ["missing", {}],
])
  test(`a preview with ${label} binding metadata cannot write to the live inbox`, async (t) => {
    const { send, inbox } = await setup(t, "direct", {
      site: connectedForm,
      previewProps,
    })
    const result = await send(directPreview, "Preview enquiry")
    assert.equal(result.crm, 403)
    assert.deepEqual(await inbox("live"), [])
    assert.equal(result.enquiry, "unavailable")
  })

test("replacing and then restoring the named site leaves the inbox intact", async (t) => {
  const { send, inbox, deploy } = await setup(t, "direct")
  assert.equal((await send(live, "Before")).form, "Original enquiry")
  await deploy(scripts.revised)
  assert.equal((await send(live, "During")).form, "Group booking enquiry")
  await deploy(scripts.original)
  assert.equal((await send(live, "After")).form, "Original enquiry")
  assert.deepEqual(await inbox("live"), ["Before", "During", "After"])
})
