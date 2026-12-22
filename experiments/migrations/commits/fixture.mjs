import { fileURLToPath } from "node:url"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { receiptSchema } from "./plan.mjs"

export const schema = [
  receiptSchema,
  "CREATE TABLE sessions(id TEXT PRIMARY KEY NOT NULL, remaining INTEGER NOT NULL CHECK(remaining>=0), version INTEGER NOT NULL DEFAULT 1)",
  "CREATE TABLE members(id TEXT PRIMARY KEY NOT NULL, active INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1)",
  "CREATE TABLE bookings(id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL REFERENCES sessions(id), member_id TEXT NOT NULL REFERENCES members(id), version INTEGER NOT NULL DEFAULT 1)",
  "INSERT INTO sessions(id,remaining) VALUES('mon',0),('tue',0),('fri',1)",
  "INSERT INTO members(id,active) VALUES('asha',1),('priya',1)",
  "INSERT INTO bookings(id,session_id,member_id) VALUES('b1','mon','asha'),('b2','tue','priya')",
]

export async function workers(t) {
  const moduleFile = (name) => ({
    type: "ESModule",
    path: fileURLToPath(new URL(name, import.meta.url)),
  })
  const client = moduleFile("../build/commits/site.js")
  const harness = moduleFile("./harness.mjs")
  const base = { modules: true, compatibilityDate: "2026-12-01" }
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          ...base,
          name: "site",
          modules: [harness, client],
          serviceBindings: { RUNTIME: "runtime" },
        },
        {
          ...base,
          name: "runtime",
          modules: ["runtime.mjs", "plan.mjs"].map(moduleFile),
          d1Databases: { DB: "abhyas" },
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  const db = await mf.getD1Database("DB", "runtime")
  await db.batch(schema.map((sql) => db.prepare(sql)))
  async function site(input) {
    const response = await mf.dispatchFetch("http://site.example/", {
      method: "POST",
      body: JSON.stringify(input),
    })
    if (!response.ok) throw new Error(await response.text())
    return response.json()
  }
  return {
    db,
    assign: (booking, target, key) =>
      site({ action: "assign", booking, target, key }),
    load: (booking, target = "fri") =>
      site({ action: "load", booking, target }),
    move: (snapshot, key) => site({ action: "move", snapshot, key }),
    rows: async (sql) => (await db.prepare(sql).all()).results,
    exec: (sql) => db.prepare(sql).run(),
  }
}
