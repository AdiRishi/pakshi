import assert from "node:assert/strict"
import { test } from "node:test"
import { createSite } from "./catalogue.ts"
import { check } from "./check.ts"
import { sample, upcoming } from "./sample.ts"
import { courses } from "./schema.ts"

test("the next course with the same start time survives the page boundary", async (t) => {
  const db = await sample(courses.indexes)
  t.after(() => db.close())
  const { list } = createSite(db.binding).data.courses
  const query = {
    where: {
      instructor: 7,
      published: true,
      startsAt: { gte: new Date("2027-01-01") },
    },
    orderBy: { startsAt: "asc" },
    include: { instructor: true },
    limit: 1,
  } as const
  const first = await list(query)
  assert.equal(first.items[0].id, 7)
  assert.ok(first.nextCursor)
  const second = await list({ ...query, cursor: first.nextCursor })
  assert.deepEqual(second.items, [
    {
      id: 107,
      title: "Course 107",
      instructorId: 7,
      published: true,
      startsAt: new Date("2027-01-01"),
      instructor: { id: 7, name: "Teacher 7" },
    },
  ])
})

test("without include the final page has only the instructor ID and no continuation", async (t) => {
  const db = await sample(courses.indexes)
  t.after(() => db.close())
  const { list } = createSite(db.binding).data.courses
  const page = await list({
    where: { title: "Course 107" },
    orderBy: { startsAt: "asc" },
    limit: 1,
  })
  assert.deepEqual(page, {
    items: [
      {
        id: 107,
        title: "Course 107",
        instructorId: 7,
        published: true,
        startsAt: new Date("2027-01-01"),
      },
    ],
    nextCursor: null,
  })
})

test("an undefined instructor cannot silently broaden a query", async (t) => {
  const db = await sample(courses.indexes)
  t.after(() => db.close())
  const { list } = createSite(db.binding).data.courses
  await assert.rejects(
    list({
      // @ts-expect-error A JavaScript caller can still send an explicit undefined.
      where: { instructor: undefined, published: true },
      orderBy: { startsAt: "asc" },
      limit: 10,
    }),
    /undefined/,
  )
})

test("only the exercised catalogue without an instructor needs a second index", async () => {
  const focused = await check(courses.indexes, async (site) => {
    await upcoming(site, 7)
  })
  assert.deepEqual(focused.suggestions, [])
  const report = await check(courses.indexes, async (site) => {
    await upcoming(site, 7)
    await upcoming(site)
    await upcoming(site)
  })
  assert.deepEqual(
    report.suggestions.map((s) => s.index),
    [["published", "startsAt"]],
  )
  assert.ok(report.suggestions[0].after < report.suggestions[0].before)
})

test("a general catalogue index alone leaves the instructor search expensive", async () => {
  const report = await check([["published", "startsAt"]], async (site) => {
    await upcoming(site, 7)
    await upcoming(site)
  })
  assert.deepEqual(
    report.suggestions.map((s) => s.index),
    [["instructor", "published", "startsAt"]],
  )
  assert.ok(report.suggestions[0].after < report.suggestions[0].before)
})

test("equivalent ordering of the equality columns does not prompt a redundant index", async () => {
  const report = await check(
    [
      ["published", "instructor", "startsAt"],
      ["published", "startsAt"],
    ],
    async (site) => {
      await upcoming(site, 7)
      await upcoming(site)
    },
  )
  assert.deepEqual(report.suggestions, [])
})

test("suggestions omit filter values and query parameters", async () => {
  const report = await check([], async (site) => {
    await site.data.courses.list({
      where: { title: "Confidential title" },
      orderBy: { startsAt: "asc" },
      limit: 10,
    })
  })
  assert.deepEqual(
    report.suggestions.map((s) => s.index),
    [["title", "startsAt"]],
  )
  assert.doesNotMatch(JSON.stringify(report), /Confidential title/)
})

test("descending pagination stops at the original start date", async (t) => {
  const db = await sample(courses.indexes)
  t.after(() => db.close())
  const { list } = createSite(db.binding).data.courses
  const query = {
    where: {
      instructor: 8,
      published: true,
      startsAt: { gte: new Date("2027-02-19") },
    },
    orderBy: { startsAt: "desc" },
    limit: 1,
  } as const
  const first = await list(query)
  assert.equal(first.items[0].id, 9908)
  assert.ok(first.nextCursor)
  const last = await list({ ...query, cursor: first.nextCursor })
  assert.equal(last.items[0].id, 9808)
  assert.equal(last.nextCursor, null)
})
