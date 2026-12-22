import assert from "node:assert/strict"
import test from "node:test"
import { Effect } from "effect"
import { forCustomer, purchase, storage } from "./fixtures.ts"
import { client } from "./generated/school.test-client.ts"
import { RecurringBilling } from "./payments/recurring.ts"

test("the library respects purchases and coexists with subscriptions.current", async () => {
  const read = (id: string) =>
    Effect.gen(function* () {
      const site = yield* client
      return yield* Effect.promise(() =>
        Promise.all([site.courses.current(), site.subscriptions.current()]),
      )
    }).pipe(forCustomer(id), Effect.scoped)
  const school = Effect.gen(function* () {
    yield* purchase
    return yield* Effect.all([read("priya"), read("dev")], {
      concurrency: "unbounded",
    })
  }).pipe(
    Effect.provideService(RecurringBilling, {
      coverage: () => Effect.succeed("missing"),
    }),
    Effect.provide(storage),
  )
  assert.deepEqual(await Effect.runPromise(school), [
    [["course-recording"], "none"],
    [[], "none"],
  ])
})

test("a date in an external module reaches the site as a Date", async () => {
  const read = Effect.gen(function* () {
    const site = yield* client
    const session = yield* Effect.promise(() => site.courses.nextSession())
    return session.toISOString()
  }).pipe(
    forCustomer("priya"),
    Effect.provideService(RecurringBilling, {
      coverage: () => Effect.succeed("missing"),
    }),
    Effect.provide(storage),
    Effect.scoped,
  )
  assert.equal(await Effect.runPromise(read), "2027-01-01T09:00:00.000Z")
})
