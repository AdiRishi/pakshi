import { WorkerEntrypoint } from "cloudflare:workers"

const grantForUser = `SELECT 1 FROM customers c
  JOIN recording_grants g ON g.customer_id=c.id
  WHERE c.user_id=? AND g.recording='yoga'`

export function checkRecording(db, user) {
  return db.prepare(grantForUser).bind(user).first()
}

export async function openReport(db, user, input) {
  if (typeof input?.checkoutId !== "string" || input.checkoutId.length !== 36)
    return new Response(null, { status: 400 })
  const code = crypto.randomUUID()
  await db
    .prepare(
      `INSERT INTO support_reports(id,checkout_id,account_match,expires)
     SELECT ?,ch.id,recipient.user_id=?,unixepoch()+86400
     FROM checkout ch JOIN customers recipient ON recipient.id=ch.customer_id
     WHERE ch.id=? AND ch.offer='guided-course' AND NOT EXISTS (${grantForUser})`,
    )
    .bind(code, user, input.checkoutId, user)
    .run()
  // A visitor must get the same response for an unknown checkout.
  return Response.json({ code }, { headers: { "cache-control": "no-store" } })
}

async function inspect(db, code) {
  const row = await db
    .prepare(
      `SELECT r.account_match AS sameAccount, p.verified_at AS paidAt,
      g.customer_id IS NOT NULL AS hasAccess
     FROM support_reports r JOIN checkout ch ON ch.id=r.checkout_id
     LEFT JOIN payments p ON p.checkout_id=ch.id
     LEFT JOIN recording_grants g ON g.customer_id=ch.customer_id AND g.recording='yoga'
     WHERE r.id=? AND r.expires>unixepoch()`,
    )
    .bind(code)
    .first()
  if (!row) return null
  return {
    reportedAccess: "denied",
    accountAtReport:
      row.sameAccount === null
        ? "unknown"
        : row.sameAccount
          ? "recipient"
          : "different",
    payment: row.paidAt === null ? "unconfirmed" : "verified",
    recipientAccessNow: row.hasAccess ? "granted" : "absent",
  }
}

export class Reports extends WorkerEntrypoint {
  read(code) {
    return inspect(this.env.DB, code)
  }
}

export async function inspectReport(env, directory, user, input) {
  const allowed = await env.DB.prepare(
    "SELECT 1 FROM support_staff WHERE user_id=?",
  )
    .bind(user)
    .first()
  if (!allowed) return new Response(null, { status: 403 })
  if (typeof input?.code !== "string" || input.code.length !== 36)
    return new Response(null, { status: 400 })
  const report =
    directory === "cloud"
      ? await env.REPORTS.read(input.code)
      : await inspect(env.DB, input.code)
  return Response.json(report, {
    status: report ? 200 : 404,
    headers: { "cache-control": "no-store" },
  })
}
