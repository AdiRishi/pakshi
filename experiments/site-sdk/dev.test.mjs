import assert from "node:assert/strict"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { model, route, project } from "./project.mjs"
import { start } from "./dev.mjs"

async function eventually(check) {
  const deadline = Date.now() + 4000
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (Date.now() >= deadline) throw error
      await delay(30)
    }
  }
}

test("one Vite session tracks a rename across the site, validators, stored values and documentation", async (t) => {
  const app = await project(t)
  const host = await start(app.root)
  t.after(host.close)
  const old = await host.connect()
  const original = await host.card()
  const course = await original.newCourse(old)
  assert.equal(await original.courseCard(old, course.id), "MORNING YOGA")
  assert.match(await host.docs(), /courses.title \(string\)/)
  await app.save(model, (await app.read(model)).replace("title:", "headline:"))
  await eventually(async () =>
    assert.match(await host.docs(), /courses.headline \(string\)/),
  )
  assert.doesNotMatch(await host.docs(), /courses.title/)
  await assert.rejects(original.newCourse(old), /Schema changed/)
  const fresh = await host.connect()
  await assert.rejects(original.newCourse(fresh), /excess property[\s\S]*title/)
  await assert.rejects(
    fresh.data.courses.create({
      headline: 42,
      startsAt: new Date("2027-01-01"),
      published: false,
    }),
    /Expected string[\s\S]*headline/,
  )
  await app.save(route, (await app.read(route)).replaceAll("title", "headline"))
  await eventually(async () =>
    assert.equal(
      await (await host.card()).courseCard(fresh, course.id),
      "MORNING YOGA",
    ),
  )
  assert.equal(
    (await (await host.card()).newCourse(fresh)).headline,
    "Morning yoga",
  )
})

test("invalid schema edits block docs and writes until the agent fixes the field key", async (t) => {
  const app = await project(t)
  const host = await start(app.root)
  t.after(host.close)
  const old = await host.connect()
  const routeModule = await host.card()
  const before = await routeModule.newCourse(old)
  const source = await app.read(model)
  await app.save(model, source.replace("course_public", "course_title"))
  await eventually(() =>
    assert.rejects(host.docs(), /Duplicate field key courses.course_title/),
  )
  await assert.rejects(routeModule.newCourse(old), /Duplicate field key/)
  await app.save(model, source)
  await eventually(async () =>
    assert.equal(
      await routeModule.courseCard(await host.connect(), before.id),
      "MORNING YOGA",
    ),
  )
})

test("the SDK and agent docs describe Date values while the JSON record carries a string", async (t) => {
  const app = await project(t)
  const host = await start(app.root)
  t.after(host.close)
  const site = await host.connect()
  const course = await (await host.card()).newCourse(site)
  const saved = await site.data.courses.get(course.id)
  assert.equal(saved.startsAt.toISOString(), "2027-01-01T09:00:00.000Z")
  assert.match(
    await host.docs(),
    /courses.startsAt \(Date\) When the class begins\./,
  )
  assert.equal(
    (await host.jsonSchema("courses")).properties.startsAt.type,
    "string",
  )
  await assert.rejects(
    site.data.courses.create({
      title: "Yoga",
      published: true,
      startsAt: "2027-01-01",
    }),
    /Date[\s\S]*startsAt/,
  )
})

test("changing a field description updates the guide without invalidating a caller", async (t) => {
  const app = await project(t)
  const host = await start(app.root)
  t.after(host.close)
  const client = await host.connect()
  const before = await (await host.card()).newCourse(client)
  await app.save(
    model,
    (await app.read(model)).replace(
      "Visible to visitors.",
      "Show on the homepage.",
    ),
  )
  await eventually(async () =>
    assert.match(await host.docs(), /Show on the homepage/),
  )
  assert.deepEqual(await client.data.courses.get(before.id), before)
})
