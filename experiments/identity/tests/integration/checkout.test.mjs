import assert from "node:assert/strict"
import test from "node:test"
import { setup } from "../../fixture.mjs"
import { afterVerifiedPayment } from "../../checkout.mjs"

const guide = { offer: "printed-guide", idempotencyKey: "order-3" }

test("two clicks on one purchase give the buyer one checkout, and a new purchase gets another", async (t) => {
  const { abhyas: site } = await setup(t)
  const submit = async (body) => {
    const response = await site.send("/checkout", { ...site.guest, body })
    assert.ok(response.ok)
    return response.json()
  }
  const clicks = await Promise.all([submit(guide), submit(guide)])
  assert.equal(clicks[0].checkoutId, clicks[1].checkoutId)
  const confirmed = await submit(guide)
  assert.equal(confirmed.status, "ready")
  assert.equal(confirmed.action.type, "redirect")
  assert.equal(confirmed.checkoutId, clicks[0].checkoutId)
  const next = await submit({ ...guide, idempotencyKey: "order-4" })
  assert.notEqual(confirmed.checkoutId, next.checkoutId)
  await afterVerifiedPayment(site.db, confirmed.checkoutId)
  assert.deepEqual(await submit(guide), {
    status: "paid",
    checkoutId: confirmed.checkoutId,
  })
})

test("a guest key alone cannot reopen the buyer's payment screen", async (t) => {
  const { abhyas: site } = await setup(t)
  const first = await site.send("/checkout", { ...site.guest, body: guide })
  assert.equal(first.status, 200)
  const other = await site.send("/checkout", {
    ...site.otherGuest,
    body: guide,
  })
  assert.equal(other.status, 403)
  const changed = await site.send("/checkout", {
    ...site.guest,
    body: { ...guide, presentation: "embedded" },
  })
  assert.equal(changed.status, 409)
})

for (const adapter of ["replay", "receipt", "unknown"]) {
  test(`a lost provider reply preserves the existing purchase with ${adapter} recovery`, async (t) => {
    const { abhyas: site } = await setup(t, { adapter, loseReply: true })
    const user = await site.login("learner@example.test")
    const body = {
      offer: "guided-course",
      recipient: { id: user.id },
      idempotencyKey: "yoga-monday",
      presentation: "embedded",
    }
    const start = async () =>
      (await site.send("/checkout", { ...user, body })).json()
    const first = await start()
    assert.equal(first.status, "pending")
    const again = await start()
    assert.equal(first.checkoutId, again.checkoutId)
    assert.equal(site.payments.size, 1)
    if (adapter === "unknown") {
      assert.deepEqual(again, first)
      return
    }
    assert.equal(again.status, "ready")
    assert.equal(again.action.type, "embedded")
    assert.equal(
      again.action.provider,
      adapter === "receipt" ? "razorpay" : "stripe",
    )
    assert.deepEqual(await start(), again)
  })
}
