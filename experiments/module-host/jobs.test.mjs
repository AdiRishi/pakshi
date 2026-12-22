import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"

const purchase = (id, customerId = "priya") => ({
  id,
  customerId,
  offer: "guided-course",
})

async function setup(t, { delayed = false } = {}) {
  const base = { modules: true, compatibilityDate: "2026-12-01" }
  const targets = ["ABHYAS", "SCHOOL"]
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          ...base,
          name: "scheduler",
          scriptPath: "build/scheduler.js",
          d1Databases: { SCHEDULES: "timers" },
          queueConsumers: { work: { maxBatchSize: 5, maxBatchTimeout: 0 } },
          serviceBindings: { ABHYAS: "abhyas", SCHOOL: "school" },
        },
        ...targets.map((target) => ({
          ...base,
          name: target.toLowerCase(),
          modules: [
            ...(delayed
              ? [
                  {
                    type: "ESModule",
                    path: "build/delayed.js",
                    contents: `import Jobs from "./jobs.js"
        export default class extends Jobs {
          runBatch() {return super.runBatch(Date.now()+120_000)}
        }`,
                  },
                ]
              : []),
            { type: "ESModule", path: "build/jobs.js" },
            { type: "ESModule", path: "build/delivery.js" },
          ],
          d1Databases: { DB: target },
          bindings: { TARGET: target },
          queueProducers: { JOBS: "work" },
          serviceBindings: { SITE: "site" },
        })),
        {
          ...base,
          name: "site",
          modules: [
            {
              type: "ESModule",
              path: "build/fixture.js",
              contents: `import Site from "./course.js"
            export default class extends Site {
              async checkoutPaid(checkout, data) {
                if(checkout.id === "broken") throw new Error("Handler failed")
                return super.checkoutPaid(checkout,data)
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
  const schema = await readFile("delivery-schema.sql", "utf8")
  const db = await mf.getD1Database("DB", "abhyas")
  await db.exec(schema)
  await (await mf.getD1Database("DB", "school")).exec(schema)
  const { ABHYAS, SCHOOL } = await mf.getBindings("scheduler")
  const timers = await mf.getD1Database("SCHEDULES", "scheduler")
  await timers.exec(
    "CREATE TABLE weekly(target TEXT PRIMARY KEY, occurrence INTEGER NOT NULL);\nCREATE INDEX due_schedules ON weekly(occurrence);",
  )
  const clock = await mf.getWorker("scheduler")
  return {
    db,
    ABHYAS,
    SCHOOL,
    weekly: (time) =>
      timers.prepare("INSERT INTO weekly VALUES ('ABHYAS',?)").bind(time).run(),
    tick: (scheduledTime = Date.now()) =>
      clock.scheduled({ scheduledTime, cron: "* * * * *" }),
  }
}

async function waitForRecords(t, worker, count, collection = "plans") {
  const records = await worker.records()
  await t.waitFor(
    async () => assert.equal((await records.list(collection)).length, count),
    { timeout: 5000 },
  )
  return records.list(collection)
}

test("a failed delivery insert leaves no local payment record without its event", async (t) => {
  const { db, ABHYAS } = await setup(t)
  await db
    .prepare(
      "CREATE TRIGGER stop_insert BEFORE INSERT ON deliveries BEGIN SELECT RAISE(ABORT,'no space'); END",
    )
    .run()
  await assert.rejects(
    async () => ABHYAS.recordPaid(purchase("c1")),
    /no space/,
  )
  assert.equal(await ABHYAS.isPaid("c1"), false)
  await db.exec("DROP TRIGGER stop_insert")
  await ABHYAS.paid(purchase("c1"))
  assert.deepEqual(await waitForRecords(t, ABHYAS, 1), [
    { customerId: "priya", completedLessons: 0 },
  ])
})

test("a scheduled sweep recovers a payment when execution stopped before notifying the queue", async (t) => {
  const { ABHYAS, tick } = await setup(t)
  await ABHYAS.recordPaid(purchase("missing"))
  assert.deepEqual(await ABHYAS.pending(), [purchase("missing")])
  await tick()
  assert.deepEqual(await waitForRecords(t, ABHYAS, 1), [
    { customerId: "priya", completedLessons: 0 },
  ])
})

test("a broken purchase leaves work pending without stopping another site or later purchases", async (t) => {
  const { ABHYAS, SCHOOL, tick } = await setup(t)
  await ABHYAS.recordPaid(purchase("broken"))
  for (const id of ["c1", "c2", "c3", "c4", "c5"]) {
    await ABHYAS.recordPaid(purchase(id))
  }
  await SCHOOL.recordPaid(purchase("c1", "asha"))
  await tick()
  assert.deepEqual(await waitForRecords(t, SCHOOL, 1), [
    { customerId: "asha", completedLessons: 0 },
  ])
  const plans = await waitForRecords(t, ABHYAS, 5)
  assert.deepEqual(
    plans.map((plan) => plan.customerId),
    ["priya", "priya", "priya", "priya", "priya"],
  )
  await t.waitFor(async () =>
    assert.deepEqual(await ABHYAS.pending(), [purchase("broken")]),
  )
})

test("a notification arriving two minutes late still delivers pending work", async (t) => {
  const { ABHYAS } = await setup(t, { delayed: true })
  await ABHYAS.paid(purchase("delayed"))
  assert.deepEqual(await waitForRecords(t, ABHYAS, 1), [
    { customerId: "priya", completedLessons: 0 },
  ])
})

test("overlapping and late ticks produce one report for each intended Monday", async (t) => {
  const { ABHYAS, weekly, tick } = await setup(t)
  const monday = Date.parse("2026-12-07T09:00:00.000Z")
  await weekly(monday)
  await Promise.all([tick(monday + 60_000), tick(monday + 90_000)])
  await waitForRecords(t, ABHYAS, 1, "reports")
  await tick(Date.parse("2026-12-14T09:00:00.000Z"))
  const reports = await waitForRecords(t, ABHYAS, 2, "reports")
  assert.deepEqual(reports.map((report) => report.week).sort(), [
    "2026-12-07T09:00:00.000Z",
    "2026-12-14T09:00:00.000Z",
  ])
})
