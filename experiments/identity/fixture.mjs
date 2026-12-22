import { checkoutSchema } from "./checkout.mjs"
import { projectSchema } from "./projects.mjs"
import { DatabaseSync } from "node:sqlite"
import { getMigrations } from "better-auth/db/migration"
import { build } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { options } from "./options.mjs"
import { gzipSync } from "node:zlib"

const directories = [
  ["login", "customer", "https://account.localhost", "only-auth"],
  ["managed", "cloud", "https://console.pakshi.localhost", "control"],
  ["abhyas", "customer", "https://abhyas.localhost", "abhyas-live"],
  ["preview", "customer", "https://abhyas-preview.localhost", "abhyas-preview"],
  ["second", "customer", "https://another.localhost", "another-live"],
  ["standalone", "staff", "https://studio.school.localhost", "independent"],
  ["school", "customer", "https://school.localhost", "independent"],
]

async function install(db, directory, loginOnly) {
  const database = new DatabaseSync(":memory:")
  try {
    const plan = await getMigrations({
      ...options(directory, () => {}),
      database,
    })
    const sql = await plan.compileMigrations()
    const statements = sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
    if (directory !== "customer")
      statements.push(
        "CREATE TABLE support_staff(user_id TEXT PRIMARY KEY NOT NULL)",
        "CREATE TABLE site_editors(site_id TEXT NOT NULL,user_id TEXT NOT NULL, staff_id TEXT NOT NULL, PRIMARY KEY(site_id,user_id))",
      )
    else if (!loginOnly)
      statements.push(
        ...checkoutSchema,
        "CREATE TABLE support_reports(id TEXT PRIMARY KEY NOT NULL,checkout_id TEXT NOT NULL,account_match INTEGER,expires INTEGER NOT NULL)",
        "CREATE INDEX report_expiry ON support_reports(expires)",
        "CREATE TABLE customers (id TEXT PRIMARY KEY NOT NULL, user_id TEXT UNIQUE)",
        "CREATE TABLE recording_grants(customer_id TEXT NOT NULL, recording TEXT NOT NULL, PRIMARY KEY(customer_id,recording))",
      )
    if (directory === "cloud") statements.push(...projectSchema)
    await db.batch(statements.map((s) => db.prepare(s)))
  } finally {
    database.close()
  }
}

export async function seedStaff(host, id, email) {
  await host.db
    .prepare(
      `INSERT INTO staff_user(id,email,name,emailVerified,createdAt,updatedAt)
    VALUES (?,?,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
    )
    .bind(id, email, id)
    .run()
}

export async function setup(t, { adapter = "replay", loseReply = false } = {}) {
  const { outputFiles } = await build({
    entryPoints: ["worker.mjs", "auth.mjs"],
    outdir: "dist",
    platform: "node",
    format: "esm",
    conditions: ["workerd", "worker"],
    target: "es2023",
    bundle: true,
    minify: true,
    write: false,
    external: ["cloudflare:*"],
  })
  const scripts = new Map(
    outputFiles.map((file) => [file.path.split("/").at(-1), file.text]),
  )
  for (const [name, script] of scripts)
    t.diagnostic(
      `${name} fixture size after gzip: ${gzipSync(script).length} bytes`,
    )
  const mailbox = new Map()
  const payments = new Map()
  const sessions = new Map()
  async function paymentService(request) {
    const intent = await request.json()
    const { checkoutId, amount, currency, presentation } = intent
    const recovering = new URL(request.url).pathname === "/recover"
    if (recovering && adapter === "unknown")
      return new Response(null, { status: 503 })
    if (recovering && adapter === "receipt") {
      const saved = payments.get(checkoutId)
      if (!saved || saved.amount !== amount || saved.currency !== currency)
        return new Response(null, { status: 404 })
      return Response.json(sessions.get(checkoutId))
    }
    if (sessions.has(checkoutId)) return Response.json(sessions.get(checkoutId))
    const id = crypto.randomUUID()
    const action =
      presentation === "hosted"
        ? { type: "redirect", url: "https://payments.invalid/" + id }
        : adapter === "receipt"
          ? {
              type: "embedded",
              provider: "razorpay",
              keyId: "test",
              orderId: id,
              amount,
              currency,
            }
          : { type: "embedded", provider: "stripe", clientSecret: "test_" + id }
    payments.set(checkoutId, intent)
    sessions.set(checkoutId, action)
    if (loseReply) return new Response(null, { status: 503 })
    return Response.json(action)
  }

  const guest = { cookie: "guest=" + crypto.randomUUID() }
  const otherGuest = { cookie: "guest=" + crypto.randomUUID() }
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        ...directories
          .filter(([name]) => name !== "school")
          .map(([name, , , database]) => ({
            name,
            compatibilityDate: "2026-12-01",
            compatibilityFlags: ["nodejs_compat"],
            modules: true,
            script: scripts.get(name === "login" ? "auth.js" : "worker.js"),
            d1Databases: { DB: database },
            bindings: {
              GUESTS: {
                [guest.cookie]: "guest:1",
                [otherGuest.cookie]: "guest:2",
              },
              DIRECTORIES: directories
                .filter((row) => row[3] === database)
                .map(([, directory, origin]) => ({
                  origin,
                  directory,
                  secret: crypto.randomUUID() + crypto.randomUUID(),
                })),
            },
            serviceBindings: {
              ...(["managed", "standalone"].includes(name)
                ? { ABHYAS: "site-" + name }
                : {}),
              ...(name === "managed"
                ? {
                    OTHER: "site-other",
                    REPORTS: { name: "abhyas", entrypoint: "Reports" },
                  }
                : {}),
              ...(name === "login" ? {} : { PAYMENTS: paymentService }),
              MAIL: async (request) => {
                const { email, otp, origin } = await request.json()
                mailbox.set(origin + ":" + email, otp)
                return new Response(null)
              },
            },
          })),
        ...["managed", "standalone", "other"].map((name) => ({
          name: "site-" + name,
          compatibilityDate: "2026-12-01",
          modules: true,
          scriptPath: "site.mjs",
        })),
      ],
    }),
  )
  t.after(() => mf.dispose())
  const hosts = {}
  for (const [name, directory, origin] of directories) {
    const runtime = name === "school" ? "standalone" : name
    const db = await mf.getD1Database("DB", runtime)
    await install(db, directory, name === "login")
    const worker = await mf.getWorker(runtime)
    const send = (path, { body, cookie, from = origin } = {}) =>
      worker.fetch(origin + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin: from,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
    hosts[name] = {
      db,
      send,
      payments,
      guest,
      otherGuest,
      async code(email) {
        const handle = origin + ":" + email
        mailbox.delete(handle)
        const response = await send(
          "/api/auth/email-otp/send-verification-otp",
          { body: { email, type: "sign-in" } },
        )
        if (!response.ok)
          throw new Error("OTP request failed " + response.status)
        const code = mailbox.get(handle)
        mailbox.delete(handle)
        return code
      },
      async login(email) {
        const otp = await this.code(email)
        if (!otp) throw new Error("Test mailbox is empty")
        const signedIn = await send("/api/auth/sign-in/email-otp", {
          body: { email, otp },
        })
        if (!signedIn.ok) throw new Error("Sign-in failed " + signedIn.status)
        const token = signedIn.headers
          .getSetCookie()
          .find((c) => c.split("=")[0].endsWith(".session_token"))
        if (!token) throw new Error("Missing session cookie")
        return {
          cookie: token.split(";")[0],
          attributes: token.split(";").slice(1).join(";"),
          id: (await signedIn.json()).user.id,
        }
      },
    }
  }
  return hosts
}
