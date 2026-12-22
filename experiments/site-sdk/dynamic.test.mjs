import test from "node:test"
import assert from "node:assert/strict"
import { shop } from "./dynamic-cart.mjs"
import { form } from "./dynamic-form.mjs"
import { controls, review } from "./example/src/dynamic.ts"
import { editor } from "./language-server.mjs"
import { project } from "./project.mjs"

const printed = {
  id: "print",
  label: "Workbook",
  delivery: "shipment",
  amount: 50000,
}
const course = {
  id: "new",
  label: "New recording",
  delivery: "personalAccess",
  amount: 250000,
}
const plan = {
  id: "month",
  label: "Library",
  delivery: "personalPlan",
  amount: 99000,
}
const cart = { cartId: "basket" }
const name = { id: "name", kind: "text", required: true, label: "Name" }
const city = {
  id: "city",
  kind: "choice",
  required: true,
  label: "Location",
  options: ["Mumbai", "Pune"],
}

test("the deployed site handles a guest cart and a new course added in Studio", async () => {
  const site = shop()
  site.publish(printed)
  site.setCart([printed.id])
  assert.deepEqual(await review(site.checkout, cart.cartId), [
    "Choose delivery for Workbook",
  ])
  site.deliverTo("Mumbai")
  assert.equal((await site.checkout.prepare(cart)).status, "ready")
  site.publish(course)
  site.setCart([printed.id, course.id])
  assert.deepEqual(await review(site.checkout, cart.cartId), [
    "Sign in to continue",
    "Choose delivery for Workbook",
  ])
  site.signIn("priya")
  site.deliverTo("Mumbai")
  const prepared = await site.checkout.prepare(cart)
  assert.equal(prepared.status, "ready")
  assert.equal(prepared.quote.dueNow, 300000)
  assert.equal(prepared.quote.monthly, 0)
})

test("the provider must support a mixed payment even if it supports each purchase separately", async () => {
  const site = shop()
  site.publish(course)
  site.publish(plan)
  site.signIn("priya")
  for (const item of [course, plan]) {
    site.setCart([item.id])
    assert.equal((await site.checkout.prepare(cart)).status, "ready")
  }
  site.setCart([course.id, plan.id])
  assert.deepEqual(await site.checkout.prepare(cart), {
    status: "blocked",
    reason: "unsupportedCombination",
  })
})

test("one-time and recurring lines keep their terms on repricing and replay", async () => {
  const site = shop({ mixedBilling: true })
  site.publish(course)
  site.publish(plan)
  site.setCart([course.id, plan.id])
  const needs = await site.checkout.prepare(cart)
  assert.deepEqual(needs.requirements, [
    { kind: "signIn", roles: ["recipient", "subscriber"] },
  ])
  site.signIn("priya")
  const quote = await review(site.checkout, cart.cartId)
  site.publish({ ...course, amount: 400000 })
  assert.equal((await review(site.checkout, cart.cartId)).dueNow, 499000)
  const started = await site.checkout.start({ quote: quote.id })
  assert.equal(started.status, "started")
  assert.equal(site.payment(started.checkoutId).dueNow, 349000)
  assert.equal(site.payment(started.checkoutId).monthly, 99000)
  assert.deepEqual(await site.checkout.start({ quote: quote.id }), started)
})

test("changing fulfilment at the same price invalidates the old quote", async () => {
  const site = shop()
  site.publish(printed)
  site.setCart([printed.id])
  site.deliverTo("Mumbai")
  const quote = await review(site.checkout, cart.cartId)
  site.publish({ ...printed, delivery: "personalAccess" })
  assert.deepEqual(await site.checkout.start({ quote: quote.id }), {
    status: "review",
  })
  assert.deepEqual(await review(site.checkout, cart.cartId), [
    "Sign in to continue",
  ])
})

test("the runtime rechecks the customer, cart and expiry at acceptance", async () => {
  let now = 0
  const site = shop({ now: () => now })
  site.publish(course)
  site.setCart([course.id])
  site.signIn("priya")
  const quote = await review(site.checkout, cart.cartId)
  site.signIn("dev")
  assert.deepEqual(await site.checkout.start({ quote: quote.id }), {
    status: "review",
  })
  site.signIn("priya")
  site.setCart([course.id, course.id])
  assert.deepEqual(await site.checkout.start({ quote: quote.id }), {
    status: "review",
  })
  const fresh = await review(site.checkout, cart.cartId)
  now = 61000
  assert.deepEqual(await site.checkout.start({ quote: fresh.id }), {
    status: "review",
  })
})

test("a release without recurring billing refuses a subscription at publication", () => {
  const site = shop({
    features: { auth: true, subscriptions: true, payments: true },
  })
  assert.throws(() => site.publish(plan), /recurringBilling/)
})

test("a new required choice field uses the existing site control and validates the selected option", () => {
  const guide = form(Object.keys(controls))
  guide.publish([name])
  const old = guide.open()
  const draft = { name: "Priya" }
  guide.publish([name, city])
  const response = guide.submit({ revision: old.revision, answers: draft })
  assert.equal(response.status, "changed")
  const { revision, fields } = response.form
  assert.equal(controls[fields[1].kind](fields[1]), "Location (Mumbai, Pune)")
  assert.throws(() => guide.submit({ revision, answers: draft }), /city/)
  assert.throws(
    () => guide.submit({ revision, answers: { ...draft, city: "Delhi" } }),
    /city/,
  )
  assert.deepEqual(
    guide.submit({ revision, answers: { ...draft, city: "Pune" } }),
    { status: "accepted", answers: { name: "Priya", city: "Pune" } },
  )
})

test("a form requiring a missing site control cannot replace the live form", () => {
  const legacy = form(["text"])
  legacy.publish([name])
  const first = legacy.open()
  assert.throws(() => legacy.publish([name, city]), /choice control/)
  assert.deepEqual(legacy.open(), first)
})

test("the language server only offers a quote after the cart is ready", async (t) => {
  const site = await project(t)
  const file = "src/prepare.ts"
  const base = `import type {CartCheckout} from "../dynamic.ts"
declare const checkout:CartCheckout
const plan=await checkout.prepare({cartId:"a"})
`
  const wrong = base + "await checkout.start({quote:plan.quote.id})"
  await site.save(file, wrong)
  const ts = await editor(t, site, file)
  const absent = await ts.fields(base + "await checkout.start({quote:plan.")
  assert.ok(!absent.includes("quote"))
  const errors = await ts.diagnostics()
  assert.match(errors[0].message, /quote/)
  const ready =
    base + 'if(plan.status==="ready") await checkout.start({quote:plan.'
  await ts.edit(file, ready + "quote.id})")
  assert.ok((await ts.fields(ready)).includes("quote"))
  assert.deepEqual(await ts.diagnostics(), [])
})

test("the site can protect a field needed by a handler while staff change the rest", () => {
  const guide = form(Object.keys(controls), { name: "text" })
  guide.publish([name])
  assert.throws(() => guide.publish([city]), /requires name/)
  assert.throws(
    () => guide.publish([{ ...name, required: false }]),
    /requires name/,
  )
  assert.throws(() => guide.publish([{ ...city, id: "name" }]), /requires name/)
  guide.publish([{ ...name, label: "Full name" }, city])
  const published = guide.open()
  assert.equal(published.fields[0].label, "Full name")
  assert.deepEqual(
    guide.submit({
      revision: published.revision,
      answers: { name: "Priya", city: "Mumbai" },
    }).answers,
    { name: "Priya", city: "Mumbai" },
  )
})

test("two quoted tabs cannot start the same cart twice", async () => {
  const site = shop()
  site.publish(course)
  site.setCart([course.id])
  site.signIn("priya")
  const first = await review(site.checkout, cart.cartId)
  const second = await review(site.checkout, cart.cartId)
  assert.equal(
    (await site.checkout.start({ quote: first.id })).status,
    "started",
  )
  assert.equal(
    (await site.checkout.start({ quote: second.id })).status,
    "review",
  )
  assert.equal((await site.checkout.prepare(cart)).status, "blocked")
})

test("a selected form control missing its renderer produces a useful TypeScript diagnostic", async (t) => {
  const site = await project(t)
  const file = "src/controls.ts"
  const source = `import type {Controls} from "../dynamic.ts"
export const fields={text:f=>f.label} satisfies Controls`
  await site.save(file, source)
  const ts = await editor(t, site, file)
  const messages = await ts.diagnostics()
  assert.match(messages[0].message, /choice/)
  await ts.edit(
    file,
    source.replace(
      "text:f=>f.label",
      "text:f=>f.label,choice:f=>f.options.join()",
    ),
  )
  assert.deepEqual(await ts.diagnostics(), [])
})
