import assert from "node:assert/strict"
import test from "node:test"
import { readFile } from "node:fs/promises"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"

const paid = { id: "c1", customerId: "priya", offer: "guided-course" }

async function setup(t) {
  const base = { modules: true, compatibilityDate: "2026-12-01" }
  const runtime = {
    ...base,
    scriptPath: "build/delivery.js",
    d1Databases: { DB: "abhyas" },
  }
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          ...base,
          name: "harness",
          script: "export default { fetch() { return new Response(null) } }",
          serviceBindings: { LIVE: "runtime", INTERRUPTED: "interrupted" },
        },
        { ...runtime, name: "runtime", serviceBindings: { SITE: "site" } },
        {
          ...runtime,
          name: "interrupted",
          serviceBindings: { SITE: "lost-reply" },
        },
        { ...base, name: "site", scriptPath: "build/course.js" },
        {
          ...base,
          name: "lost-reply",
          modules: [
            {
              type: "ESModule",
              path: "build/lost-reply.js",
              contents: `import Site from "./course.js"
                export default class extends Site {
                  async checkoutPaid(...args) {
                    await super.checkoutPaid(...args)
                    throw new Error("reply lost after saving the plan")
                  }
                }`,
            },
            { type: "ESModule", path: "build/course.js" },
          ],
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  const db = await mf.getD1Database("DB", "runtime")
  await db.exec(await readFile("delivery-schema.sql", "utf8"))
  return mf.getBindings("harness")
}

test("a lost reply leaves the checkout paid and retry preserves the learner's progress", async (t) => {
  const { LIVE, INTERRUPTED } = await setup(t)
  await LIVE.recordPaid(paid)
  await assert.rejects(async () => INTERRUPTED.deliver("c1"), /reply lost/)
  assert.deepEqual(await LIVE.pending(), [paid])
  const data = await LIVE.records()
  assert.deepEqual(await data.list("plans"), [
    { customerId: "priya", completedLessons: 0 },
  ])
  await data.patch("plans", "c1", { completedLessons: 2 })
  await LIVE.deliver("c1")
  assert.deepEqual(await LIVE.pending(), [])
  assert.deepEqual(await data.list("plans"), [
    { customerId: "priya", completedLessons: 2 },
  ])
})

test("two payments by one learner each get a plan even with repeated notifications", async (t) => {
  const { LIVE } = await setup(t)
  await LIVE.recordPaid(paid)
  await Promise.all([LIVE.deliver("c1"), LIVE.deliver("c1")])
  await LIVE.recordPaid(paid)
  await LIVE.recordPaid({ ...paid, id: "c2" })
  assert.deepEqual(await LIVE.pending(), [{ ...paid, id: "c2" }])
  await LIVE.deliver("c2")
  const data = await LIVE.records()
  assert.deepEqual(await data.list("plans"), [
    { customerId: "priya", completedLessons: 0 },
    { customerId: "priya", completedLessons: 0 },
  ])
})

test("Abhyas skips study plans for a recording purchase", async (t) => {
  const { LIVE } = await setup(t)
  await LIVE.recordPaid({ ...paid, offer: "wellbeing-recording" })
  await LIVE.deliver("c1")
  const data = await LIVE.records()
  assert.deepEqual(await data.list("plans"), [])
  assert.deepEqual(await LIVE.pending(), [])
})
