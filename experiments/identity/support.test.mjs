import assert from "node:assert/strict"
import test from "node:test"
import { afterVerifiedPayment } from "./checkout.mjs"
import { setup, seedStaff } from "./fixture.mjs"

async function order(shop, buyer) {
  const response = await shop.send("/checkout", {
    ...buyer,
    body: {
      idempotencyKey: crypto.randomUUID(),
      offer: "guided-course",
      recipient: { id: buyer.id },
    },
  })
  assert.equal(response.status, 200)
  return (await response.json()).checkoutId
}

async function report(shop, session, checkoutId) {
  const response = await shop.send("/recordings/yoga/report", {
    ...session,
    body: { checkoutId },
  })
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.deepEqual(Object.keys(result), ["code"])
  assert.equal(result.code.length, 36)
  return result.code
}

async function support(host) {
  await seedStaff(host, "support", "helper@example.test")
  const staff = await host.login("helper@example.test")
  await host.db
    .prepare("INSERT INTO support_staff VALUES (?)")
    .bind(staff.id)
    .run()
  return (code) => host.send("/support/inspect", { ...staff, body: { code } })
}

test("support can explain a denied recording without giving the operator either identity", async (t) => {
  const { abhyas, managed, preview, standalone } = await setup(t)
  const inspect = await support(managed)
  const buyer = await abhyas.login("priya@example.test")
  const visitor = await abhyas.login("other@example.test")
  const id = await order(abhyas, buyer)
  await afterVerifiedPayment(abhyas.db, id)
  assert.equal((await abhyas.send("/recordings/yoga", buyer)).status, 200)
  assert.equal((await abhyas.send("/recordings/yoga", visitor)).status, 403)
  const code = await report(abhyas, visitor, id)
  assert.deepEqual(await (await inspect(code)).json(), {
    reportedAccess: "denied",
    accountAtReport: "different",
    payment: "verified",
    recipientAccessNow: "granted",
  })
  await t.test(
    "the visitor cannot use the code to read a report or another person's recording",
    async () => {
      assert.equal(
        (await abhyas.send("/support/inspect", { ...visitor, body: { code } }))
          .status,
        404,
      )
      assert.equal(
        (await managed.send("/support/inspect", { ...visitor, body: { code } }))
          .status,
        401,
      )
      assert.equal((await abhyas.send("/recordings/yoga", visitor)).status, 403)
    },
  )
  await t.test(
    "support cannot cross environments with a valid reference",
    async () => {
      const local = await support(standalone)
      assert.equal((await local(code)).status, 404)
      const reviewer = await preview.login("priya@example.test")
      const review = await report(
        preview,
        reviewer,
        await order(preview, reviewer),
      )
      assert.equal((await inspect(review)).status, 404)
    },
  )
  await t.test(
    "unknown purchases give visitors an opaque reference without exposing a checkout",
    async () => {
      const missing = await report(abhyas, visitor, crypto.randomUUID())
      assert.equal((await inspect(missing)).status, 404)
    },
  )
  await t.test(
    "revoking the operator's permission affects the existing session immediately",
    async () => {
      await managed.db.exec("DELETE FROM support_staff")
      assert.equal((await inspect(code)).status, 403)
    },
  )
})

test("standalone support distinguishes the original denial from a later payment and grant", async (t) => {
  const { school, standalone } = await setup(t)
  const inspect = await support(standalone)
  const buyer = await school.login("priya@example.test")
  const id = await order(school, buyer)
  const code = await report(school, buyer, id)
  assert.deepEqual(await (await inspect(code)).json(), {
    reportedAccess: "denied",
    accountAtReport: "recipient",
    payment: "unconfirmed",
    recipientAccessNow: "absent",
  })
  await afterVerifiedPayment(school.db, id)
  assert.deepEqual(await (await inspect(code)).json(), {
    reportedAccess: "denied",
    accountAtReport: "recipient",
    payment: "verified",
    recipientAccessNow: "granted",
  })
  await t.test("expiry blocks reads before cleanup", async () => {
    await school.db.exec("UPDATE support_reports SET expires=unixepoch()")
    assert.equal((await inspect(code)).status, 404)
  })
})

test("a prior grant cannot make an unconfirmed second purchase look paid", async (t) => {
  const { abhyas, managed } = await setup(t)
  const inspect = await support(managed)
  const buyer = await abhyas.login("priya@example.test")
  const visitor = await abhyas.login("other@example.test")
  await afterVerifiedPayment(abhyas.db, await order(abhyas, buyer))
  const second = await order(abhyas, buyer)
  const code = await report(abhyas, visitor, second)
  const current = await (await inspect(code)).json()
  assert.equal(current.payment, "unconfirmed")
  assert.equal(current.recipientAccessNow, "granted")
})

test("support can flag a missing grant after a partial data recovery without changing it", async (t) => {
  const { abhyas, managed } = await setup(t)
  const inspect = await support(managed)
  const buyer = await abhyas.login("priya@example.test")
  const checkout = await order(abhyas, buyer)
  await afterVerifiedPayment(abhyas.db, checkout)
  await abhyas.db.exec("DELETE FROM recording_grants")
  const code = await report(abhyas, buyer, checkout)
  assert.deepEqual(await (await inspect(code)).json(), {
    reportedAccess: "denied",
    accountAtReport: "recipient",
    payment: "verified",
    recipientAccessNow: "absent",
  })
  assert.equal((await abhyas.send("/recordings/yoga", buyer)).status, 403)
})
