import assert from "node:assert/strict"
import test from "node:test"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"

async function setup(t) {
  const base = { modules: true, compatibilityDate: "2026-12-01" }
  const runtime = {
    ...base,
    scriptPath: "build/quote.js",
    d1Databases: { DB: "training" },
  }
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          ...base,
          name: "harness",
          script: "export default { fetch() { return new Response(null) } }",
          serviceBindings: {
            WEB: "site",
            STUDIO: "pricing",
            OFFLINE: "failed",
          },
        },
        {
          ...base,
          name: "site",
          scriptPath: "build/discount.js",
          serviceBindings: { PRICING: "pricing" },
          bindings: { PARTNERS: ["priya"] },
        },
        { ...runtime, name: "pricing", serviceBindings: { SITE: "site" } },
        {
          ...runtime,
          name: "failed",
          serviceBindings: { SITE: "unavailable" },
        },
        {
          ...base,
          name: "unavailable",
          script: `import { WorkerEntrypoint } from "cloudflare:workers"
            export default class extends WorkerEntrypoint {
              discount() { throw new Error("Eligibility unavailable") }
            }`,
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  const db = await mf.getD1Database("DB", "pricing")
  await db.exec(
    [
      "CREATE TABLE carts (id TEXT PRIMARY KEY, customerId TEXT, quantity INTEGER, version INTEGER, unitPrice INTEGER, accepted TEXT);",
      "CREATE TABLE quotes (id TEXT PRIMARY KEY, cart TEXT, version INTEGER, total INTEGER, label TEXT);",
      "INSERT INTO carts VALUES ('group', 'priya', 10, 1, 100000, NULL), ('regular', 'dev', 10, 1, 100000, NULL);",
    ].join("\n"),
  )
  return mf.getBindings("harness")
}

test("the website and staff payment link quote the same rate for the buyer", async (t) => {
  const { WEB, STUDIO } = await setup(t)
  const website = await WEB.review("group")
  const link = await STUDIO.quote("group")
  for (const quote of [website, link]) {
    assert.equal(quote.total, 850000)
    assert.equal(quote.label, "Partner group rate")
  }
  assert.equal((await STUDIO.quote("regular")).total, 1000000)
})

test("reducing a group to nine requires a new review on both paths", async (t) => {
  const { WEB, STUDIO } = await setup(t)
  const website = await WEB.review("group")
  const link = await STUDIO.quote("group")
  await STUDIO.revise("group", 9)
  for (const quote of [website, link]) {
    assert.equal((await STUDIO.start(quote.id)).kind, "changed")
  }
  const revised = await WEB.review("group")
  assert.equal(revised.total, 900000)
  assert.equal(revised.label, null)
})

test("a failing rule blocks new prices but a reviewed price survives retries", async (t) => {
  const { WEB, STUDIO, OFFLINE } = await setup(t)
  const quoted = await WEB.review("group")
  await assert.rejects(
    async () => OFFLINE.quote("group"),
    /Eligibility unavailable/,
  )
  for (const pricing of [OFFLINE, STUDIO]) {
    const attempt = await pricing.start(quoted.id)
    assert.equal(attempt.kind, "ready")
    assert.equal(attempt.attempt, quoted.id)
    assert.equal(attempt.total, 850000)
  }
})

test("competing quotes for the same cart can open only one payment attempt", async (t) => {
  const { WEB, STUDIO } = await setup(t)
  const website = await WEB.review("group")
  const link = await STUDIO.quote("group")
  const attempts = await Promise.all([
    STUDIO.start(website.id),
    STUDIO.start(link.id),
  ])
  assert.deepEqual(attempts.map((a) => a.kind).sort(), ["changed", "ready"])
})
