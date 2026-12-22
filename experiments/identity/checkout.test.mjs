import assert from "node:assert/strict"
import test from "node:test"
import { setup } from "./fixture.mjs"
import { afterVerifiedPayment } from "./checkout.mjs"
import {
  buyGuide,
  buyCourse,
  subscribe,
} from "../site-sdk/example/src/purchase.ts"

function client(host, session = {}) {
  return {
    auth: {
      async requireUser() {
        const r = await host.send("/me", session)
        if (!r.ok) throw new Error("Sign in")
        return r.json()
      },
    },
    checkout: {
      async start(body) {
        const r = await host.send("/checkout", { ...session, body })
        if (!r.ok) throw new Error("Checkout refused " + r.status)
        return r.json()
      },
    },
  }
}

test("checkout uses the verified customer before payment and the saved recipient afterwards", async (t) => {
  const { abhyas: shop, second } = await setup(t)
  const { db, payments } = shop
  const priya = await shop.login("priya@example.test")
  const dev = await shop.login("dev@example.test")
  const account = client(shop, priya)
  const guest = client(shop, shop.guest)
  const recipient = await account.auth.requireUser()

  await t.test(
    "a guest order has a durable reference after payment",
    async () => {
      const { checkoutId } = await buyGuide(guest, "guest-guide")
      const paid = await afterVerifiedPayment(db, checkoutId)
      assert.ok(paid.orderId)
      assert.notEqual(paid.orderId, checkoutId)
      assert.equal("recipientId" in paid, false)
      assert.deepEqual(await afterVerifiedPayment(db, checkoutId), paid)
      await assert.rejects(
        afterVerifiedPayment(second.db, checkoutId),
        /Unknown checkout/,
      )
    },
  )

  await t.test(
    "an anonymous or different customer cannot supply the learner's ID",
    async () => {
      const input = {
        idempotencyKey: "recording",
        offer: "guided-course",
        recipient,
      }
      await assert.rejects(guest.checkout.start(input), /401/)
      await assert.rejects(client(shop, dev).checkout.start(input), /403/)
      await assert.rejects(
        account.checkout.start({
          idempotencyKey: "guest-guide",
          offer: "printed-guide",
          recipient,
        }),
        /400/,
      )
    },
  )

  await t.test(
    "login, a guest order and rejected purchases leave the customer directory untouched",
    async () => {
      assert.equal(recipient.id, priya.id)
      assert.equal(
        await db.prepare("SELECT COUNT(*) AS n FROM customers").first("n"),
        0,
      )
    },
  )

  const { checkoutId } = await buyCourse(account, "recording")
  const customerId = await db
    .prepare("SELECT id FROM customers WHERE user_id=?")
    .bind(priya.id)
    .first("id")
  assert.ok(customerId)
  assert.notEqual(customerId, recipient.id)
  await t.test(
    "a checkout starts without granting access or sending login data to payments",
    async () => {
      assert.deepEqual(payments.get(checkoutId), {
        checkoutId,
        amount: 250000,
        currency: "INR",
        mode: "once",
        presentation: "hosted",
      })
      assert.equal((await shop.send("/recordings/yoga", priya)).status, 403)
    },
  )

  await t.test(
    "recurring checkout retains the subscriber independently of its billing reference",
    async () => {
      const plan = await subscribe(account, "subscription")
      assert.equal(payments.get(plan.checkoutId).mode, "recurring")
      const paid = await afterVerifiedPayment(db, plan.checkoutId)
      assert.equal(paid.subscriberId, customerId)
      assert.ok(paid.subscriptionId)
      assert.equal("orderId" in paid, false)
    },
  )

  await t.test(
    "a previously typed recipient is rejected after the user has signed out",
    async () => {
      await shop.send("/api/auth/sign-out", { ...priya, body: {} })
      await assert.rejects(
        account.checkout.start({
          idempotencyKey: "recording",
          offer: "guided-course",
          recipient,
        }),
        /401/,
      )
    },
  )

  await t.test(
    "the verified payment reaches the original learner even after logout",
    async () => {
      const paid = await afterVerifiedPayment(db, checkoutId)
      assert.equal(paid.recipientId, customerId)
      const again = await shop.login("priya@example.test")
      assert.equal((await shop.send("/recordings/yoga", again)).status, 200)
      assert.equal((await shop.send("/recordings/yoga", dev)).status, 403)
    },
  )
})
