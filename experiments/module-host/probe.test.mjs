import assert from "node:assert/strict"
import test from "node:test"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { checkout, forms, missingProviders } from "./build/modules.js"

test("forms alone need no messaging or payment provider", () => {
  assert.deepEqual(missingProviders({ contact: forms() }, ["database"]), [])
})

test("enabling delivery makes email mandatory for that form", () => {
  assert.deepEqual(
    missingProviders({ contact: forms({ notify: "admissions" }) }, [
      "database",
    ]),
    [{ module: "contact", missing: "email" }],
  )
})

test("a live checkout cannot substitute email for a payment provider", () => {
  assert.deepEqual(
    missingProviders({ contact: forms(), shop: checkout() }, [
      "database",
      "email",
    ]),
    [{ module: "shop", missing: "payments" }],
  )
})

const approvedRules = [
  {
    action: "scoreAssessment",
    kind: "readOwn",
    collection: "assessments",
    field: "answers",
  },
  {
    action: "myBooking",
    kind: "readOwn",
    collection: "bookings",
    field: "confirmedDate",
  },
  {
    action: "confirmBooking",
    kind: "chooseOnce",
    collection: "bookings",
    role: "coordinator",
    choices: "requestedDates",
    field: "confirmedDate",
  },
]

async function setup(t, ...sites) {
  const base = { modules: true, compatibilityDate: "2026-12-01" }
  const deployments = sites.map((form, i) => ({
    ...base,
    name: "runtime-" + i,
    modules: [
      { type: "ESModule", path: "build/runtime.js" },
      { type: "ESModule", path: "build/actions.js" },
    ],
    serviceBindings: { SITE: "site" },
    d1Databases: { DB: "db-" + i },
    bindings: {
      RULES: approvedRules,
      ...(form.notify ? { NOTIFY: form.notify } : {}),
    },
  }))
  const harnesses = deployments.map(({ name }) => ({
    ...base,
    name: "harness-" + name,
    script: "export default {fetch(){return new Response(null)}}",
    serviceBindings: {
      WEB: name,
      INBOX: { name, entrypoint: "StaffInbox" },
      ACTIONS: { name, entrypoint: "Actions" },
    },
  }))
  const configuration = (site) =>
    convertV4MiniflareOptions({
      workers: [
        ...deployments,
        { ...base, name: "site", ...site },
        ...harnesses,
      ],
    })
  const mf = new Miniflare(configuration({ scriptPath: "build/site.js" }))
  async function deploy(script) {
    await mf.setOptions(
      configuration({
        modules: [
          { type: "ESModule", path: "build/release.js", contents: script },
          { type: "ESModule", path: "build/site.js" },
        ],
      }),
    )
  }
  t.after(() => mf.dispose())
  return Promise.all(
    deployments.map(async ({ name }) => {
      const db = await mf.getD1Database("DB", name)
      await db.exec(
        [
          "CREATE TABLE submissions (id TEXT PRIMARY KEY, message TEXT NOT NULL, pending_delivery TEXT);",
          "CREATE TABLE records (collection TEXT, id TEXT, owner TEXT, body TEXT, PRIMARY KEY (collection,id));",
          `INSERT INTO records VALUES ('assessments','a1','priya','{"answers":[3,1]}'), ('assessments','a2','dev','{"answers":[1,2]}');`,
          `INSERT INTO records VALUES ('bookings','b1','priya','{"requestedDates":["2027-03-12","2027-03-19"]}');`,
        ].join("\n"),
      )
      const bindings = () => mf.getBindings("harness-" + name)
      const { ACTIONS } = await bindings()
      const inbox = { list: async () => (await bindings()).INBOX.list() }
      const submit = async (message, key = "invitation-1") => {
        const { WEB } = await bindings()
        const r = await WEB.fetch("http://site.example/", {
          method: "POST",
          body: message,
          headers: { "Idempotency-Key": key },
        })
        assert.equal(r.status, 200)
        return r.json()
      }
      return { submit, inbox, actions: ACTIONS, deploy }
    }),
  )
}

test("the site can submit but has no D1 binding or inbox access", async (t) => {
  const [{ submit, inbox }] = await setup(t, forms())
  assert.deepEqual(await submit("Five places for March"), {
    status: "accepted",
    canRead: false,
    hasDatabase: false,
  })
  assert.deepEqual(await inbox.list(), [
    { message: "Five places for March", pending_delivery: null },
  ])
})

test("a publisher controls new form submissions without gaining inbox access", async (t) => {
  const [{ submit, deploy, inbox }] = await setup(t, forms())
  await submit("Original enquiry")
  await deploy(`import Site from "./site.js"
    export default class extends Site {
      receive(id, message, form) {
        return super.receive(id, "Group training: " + message, form)
      }
    }`)
  assert.deepEqual(await submit("Six places", "invitation-2"), {
    status: "accepted",
    canRead: false,
    hasDatabase: false,
  })
  assert.deepEqual(await inbox.list(), [
    { message: "Original enquiry", pending_delivery: null },
    { message: "Group training: Six places", pending_delivery: null },
  ])
})

test("concurrent retries produce one submission with one pending delivery", async (t) => {
  const [{ submit, inbox }] = await setup(t, forms({ notify: "admissions" }))
  const result = await Promise.all([
    submit("Five places for March"),
    submit("Five places for March"),
  ])
  assert.deepEqual(
    result.map((r) => r.status),
    ["accepted", "accepted"],
  )
  assert.equal((await submit("A different request")).status, "conflict")
  assert.deepEqual(await inbox.list(), [
    { message: "Five places for March", pending_delivery: "admissions" },
  ])
})

test("the same site code and retry key work independently for two deployments", async (t) => {
  const [a, b] = await setup(t, forms(), forms({ notify: "bookings" }))
  await Promise.all([a.submit("Five places"), b.submit("Two places")])
  assert.deepEqual(await a.inbox.list(), [
    { message: "Five places", pending_delivery: null },
  ])
  assert.deepEqual(await b.inbox.list(), [
    { message: "Two places", pending_delivery: "bookings" },
  ])
})

const priya = { origin: "site", id: "priya" }
const dev = { origin: "site", id: "dev" }
const coordinator = { origin: "studio", id: "sara", role: "coordinator" }

test("site scoring code only receives answers belonging to the current customer", async (t) => {
  const [{ actions }] = await setup(t, forms())
  const scores = await Promise.all([
    actions.run(priya, "scoreAssessment", "a1"),
    actions.run(dev, "scoreAssessment", "a2"),
    actions.run(dev, "scoreAssessment", "a1"),
    actions.run(priya, "scoreAssessment", "missing"),
  ])
  assert.deepEqual(scores, [7, 4, null, null])
})

test("a coordinator visiting the site cannot exercise Studio permissions", async (t) => {
  const [{ actions }] = await setup(t, forms())
  const visitor = { ...coordinator, origin: "site" }
  assert.equal(await actions.run(visitor, "scoreAssessment", "a1"), null)
  assert.equal(
    await actions.run(visitor, "confirmBooking", "b1", "2027-03-12"),
    "forbidden",
  )
})

test("only coordinators in Studio can select a requested date", async (t) => {
  const [{ actions }] = await setup(t, forms())
  assert.equal(
    await actions.run(
      { ...coordinator, role: "editor" },
      "confirmBooking",
      "b1",
      "2027-03-12",
    ),
    "forbidden",
  )
  assert.equal(
    await actions.run(coordinator, "confirmBooking", "b1", "2027-03-26"),
    "conflict",
  )
  assert.equal(await actions.run(priya, "myBooking", "b1"), "pending")
  assert.equal(
    await actions.run(coordinator, "confirmBooking", "b1", "2027-03-12"),
    "saved",
  )
  assert.equal(await actions.run(priya, "myBooking", "b1"), "2027-03-12")
  assert.equal(await actions.run(dev, "myBooking", "b1"), null)
})

test("two confirmations cannot silently replace each other", async (t) => {
  const [{ actions }] = await setup(t, forms())
  const [first, second] = await Promise.all([
    actions.run(coordinator, "confirmBooking", "b1", "2027-03-12"),
    actions.run(coordinator, "confirmBooking", "b1", "2027-03-19"),
  ])
  assert.deepEqual([first, second].sort(), ["conflict", "saved"])
  assert.equal(
    await actions.run(priya, "myBooking", "b1"),
    first === "saved" ? "2027-03-12" : "2027-03-19",
  )
})
