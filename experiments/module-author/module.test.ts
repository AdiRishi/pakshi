import assert from "node:assert/strict"
import test from "node:test"
import { Effect, Layer } from "effect"
import { storage, purchase, forCustomer } from "./fixtures.ts"
import { client as basic } from "./generated/basic.test-client.ts"
import { client } from "./generated/site.test-client.ts"
import { dashboard, recording } from "./site/example.ts"
import { RecurringBilling } from "./payments/recurring.ts"
import { reconcileMembership } from "./sites.ts"

test("a recording purchase works on a site without a billing provider", async () => {
  const watch = Effect.gen(function* () {
    yield* purchase
    const site = yield* basic
    return yield* Effect.promise(() => recording(site))
  }).pipe(forCustomer("priya"), Effect.provide(storage), Effect.scoped)
  assert.equal(await Effect.runPromise(watch), true)
})

test("membership expiry removes only its own grant, preserving the purchase", async () => {
  let active = true
  const billing = Layer.succeed(RecurringBilling, {
    coverage: () => Effect.succeed(active ? "covered" : "lapsed"),
  })
  const read = (id: string) =>
    Effect.gen(function* () {
      yield* reconcileMembership({ customer: id, resource: "course-recording" })
      const site = yield* client
      return yield* Effect.promise(() => dashboard(site))
    }).pipe(forCustomer(id), Effect.scoped)
  const journey = Effect.gen(function* () {
    yield* purchase
    const before = yield* Effect.all([read("priya"), read("dev")], {
      concurrency: "unbounded",
    })
    active = false
    const after = yield* Effect.all([read("priya"), read("dev")], {
      concurrency: "unbounded",
    })
    return { before, after }
  }).pipe(Effect.provide([storage, billing]))
  assert.deepEqual(await Effect.runPromise(journey), {
    before: [
      { membership: "active", canWatch: true },
      { membership: "active", canWatch: true },
    ],
    after: [
      { membership: "expired", canWatch: true },
      { membership: "expired", canWatch: false },
    ],
  })
})
