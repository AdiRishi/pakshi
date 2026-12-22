import assert from "node:assert/strict"
import test from "node:test"
import { project } from "./project.mjs"
import { editor } from "./language-server.mjs"

test(
  "checkout shows an agent what the selected offer needs",
  { timeout: 12000 },
  async (t) => {
    const site = await project(t)
    const file = "src/checkout-route.ts"
    const setup = `import type {Store} from "../checkout.ts"
import type {store} from "./offers.ts"
declare const site: Store<typeof store>
declare const idempotencyKey: string
`
    await site.save(file, setup)
    const ts = await editor(t, site, file)
    const call =
      setup +
      'await site.checkout.start({idempotencyKey,offer:"guided-course", '
    await ts.edit(file, call + "})")
    const missing = await ts.diagnostics()
    t.diagnostic("Explicit requirement: " + missing[0].message)
    const fields = await ts.fields(call)
    t.diagnostic("Completions: " + fields.join(", "))
    assert.match(missing[0].message, /recipient/)
    assert.ok(fields.includes("recipient"))
    assert.ok(!fields.includes("subscriber"))
    const suggestion = await ts.suggestion(call, "recipient")
    assert.match(
      suggestion.documentation.value,
      /await site.auth.requireUser\(\)/,
    )
    t.diagnostic(suggestion.documentation.value)
    await ts.edit(file, call + "recipient:await site.auth.requireUser()})")
    assert.deepEqual(await ts.diagnostics(), [])
    const recurring =
      setup +
      'await site.checkout.start({idempotencyKey,offer:"library-monthly", '
    await ts.edit(file, recurring + "})")
    assert.ok((await ts.fields(recurring)).includes("subscriber"))
    const printed =
      setup +
      'await site.checkout.start({idempotencyKey,offer:"printed-guide"})'
    await ts.edit(file, printed)
    assert.deepEqual(await ts.diagnostics(), [])
  },
)

test("an incompatible provider is reported at the offer configuration", async (t) => {
  const site = await project(t)
  const file = "src/merchant.ts"
  const example = `import {configure} from "../checkout.ts"
configure({"library-monthly":"personalPlan"},{auth:true,subscriptions:true})`
  await site.save(file, example)
  const ts = await editor(t, site, file)
  const errors = await ts.diagnostics()
  t.diagnostic(errors.map((d) => d.message).join("\n"))
  assert.match(errors[0].message, /recurringBilling/)
  await ts.edit(
    file,
    example.replace(
      "subscriptions:true",
      "subscriptions:true,recurringBilling:true",
    ),
  )
  assert.deepEqual(await ts.diagnostics(), [])
})
