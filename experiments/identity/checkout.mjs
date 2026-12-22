import { rules } from "../site-sdk/example/checkout.ts"
import { offers } from "../site-sdk/example/src/offers.ts"

export const checkoutSchema = [
  `CREATE TABLE checkout(
    id TEXT PRIMARY KEY NOT NULL, purchase_key TEXT NOT NULL UNIQUE, buyer TEXT NOT NULL,
    offer TEXT NOT NULL, delivery TEXT NOT NULL, customer_id TEXT, reference TEXT NOT NULL,
    amount INTEGER NOT NULL, currency TEXT NOT NULL, mode TEXT NOT NULL,
    presentation TEXT NOT NULL, action TEXT
  )`,
  "CREATE TABLE payments(checkout_id TEXT PRIMARY KEY NOT NULL, verified_at INTEGER NOT NULL)",
  "CREATE TABLE orders(id TEXT PRIMARY KEY NOT NULL,checkout_id TEXT UNIQUE NOT NULL)",
  "CREATE TABLE subscriptions(id TEXT PRIMARY KEY NOT NULL,checkout_id TEXT UNIQUE NOT NULL,subscriber_id TEXT NOT NULL)",
]

const prices = {
  "printed-guide": 50000,
  "guided-course": 250000,
  "library-monthly": 99000,
}

export async function start(env, identity, request) {
  const input = await request.json()
  if (typeof input?.offer !== "string" || !Object.hasOwn(offers, input.offer))
    return new Response(null, { status: 400 })
  const { offer, idempotencyKey, presentation = "hosted" } = input
  const delivery = offers[offer]
  const { customerField: field, mode } = rules[delivery]
  if (
    typeof idempotencyKey !== "string" ||
    !idempotencyKey.trim() ||
    !["hosted", "embedded"].includes(presentation) ||
    Object.keys(input).some(
      (key) =>
        !["offer", "idempotencyKey", "presentation", field].includes(key),
    )
  )
    return new Response(null, { status: 400 })
  if (field && !identity) return new Response(null, { status: 401 })
  const user = identity?.user.id
  if (field && user !== input[field]?.id)
    return new Response(null, { status: 403 })
  const guest = env.GUESTS[request.headers.get("cookie")]
  const buyer = user ? "user:" + user : guest
  if (typeof buyer !== "string") return new Response(null, { status: 401 })

  const db = env.DB
  const candidate = crypto.randomUUID()
  const statements = []
  if (field)
    statements.push(
      db
        .prepare(
          "INSERT INTO customers(id,user_id) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING",
        )
        .bind(crypto.randomUUID(), user),
    )
  statements.push(
    db
      .prepare(
        `INSERT INTO checkout
      (id,purchase_key,buyer,offer,delivery,customer_id,reference,amount,currency,mode,presentation)
      VALUES(?,?,?,?,?,(SELECT id FROM customers WHERE user_id=?),?,?,'INR',?,?)
      ON CONFLICT(purchase_key) DO NOTHING`,
      )
      .bind(
        candidate,
        idempotencyKey,
        buyer,
        offer,
        delivery,
        field ? user : null,
        crypto.randomUUID(),
        prices[offer],
        mode,
        presentation,
      ),
    db
      .prepare(
        `SELECT c.*, p.verified_at FROM checkout c
      LEFT JOIN payments p ON p.checkout_id=c.id WHERE c.purchase_key=?`,
      )
      .bind(idempotencyKey),
  )
  const results = await db.batch(statements)
  const saved = results.at(-1).results[0]
  if (saved.buyer !== buyer) return new Response(null, { status: 403 })
  if (saved.offer !== offer || saved.presentation !== presentation)
    return new Response(null, { status: 409 })

  const checkoutId = saved.id
  if (saved.verified_at !== null)
    return Response.json({ status: "paid", checkoutId })
  if (saved.action)
    return Response.json({
      status: "ready",
      checkoutId,
      action: JSON.parse(saved.action),
    })

  const operation = candidate === checkoutId ? "start" : "recover"
  const pending = () =>
    Response.json({ status: "pending", checkoutId }, { status: 202 })
  let action
  try {
    const payment = await env.PAYMENTS.fetch(
      "https://payments.invalid/" + operation,
      {
        method: "POST",
        body: JSON.stringify({
          checkoutId,
          amount: saved.amount,
          currency: saved.currency,
          mode: saved.mode,
          presentation,
        }),
      },
    )
    if (!payment.ok) return pending()
    action = await payment.json()
  } catch {
    return pending()
  }
  const ready = await db
    .prepare(
      `UPDATE checkout SET action=COALESCE(action,?)
    WHERE id=? AND NOT EXISTS (SELECT 1 FROM payments WHERE checkout_id=?)
    RETURNING action`,
    )
    .bind(JSON.stringify(action), checkoutId, checkoutId)
    .first()
  if (!ready) return Response.json({ status: "paid", checkoutId })
  return Response.json({
    status: "ready",
    checkoutId,
    action: JSON.parse(ready.action),
  })
}

// The test driver calls this only after simulated provider verification.
export async function afterVerifiedPayment(db, checkoutId) {
  const saved = await db
    .prepare("SELECT * FROM checkout WHERE id=?")
    .bind(checkoutId)
    .first()
  if (!saved) throw new Error("Unknown checkout")
  const { offer, reference, customer_id: customer } = saved
  const payment = db
    .prepare(
      "INSERT INTO payments VALUES(?,unixepoch()) ON CONFLICT DO NOTHING",
    )
    .bind(checkoutId)
  switch (saved.delivery) {
    case "shipment":
      await db.batch([
        payment,
        db
          .prepare(
            "INSERT INTO orders VALUES(?,?) ON CONFLICT(checkout_id) DO NOTHING",
          )
          .bind(reference, checkoutId),
      ])
      return { checkoutId, offer, orderId: reference }
    case "personalAccess":
      await db.batch([
        payment,
        db
          .prepare(
            "INSERT INTO recording_grants VALUES(?,?) ON CONFLICT DO NOTHING",
          )
          .bind(customer, "yoga"),
      ])
      return { checkoutId, offer, recipientId: customer }
    case "personalPlan":
      await db.batch([
        payment,
        db
          .prepare(
            "INSERT INTO subscriptions VALUES(?,?,?) ON CONFLICT(checkout_id) DO NOTHING",
          )
          .bind(reference, checkoutId, customer),
      ])
      return {
        checkoutId,
        offer,
        subscriptionId: reference,
        subscriberId: customer,
      }
  }
}
