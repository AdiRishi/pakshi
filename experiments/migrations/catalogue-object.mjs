import { Miniflare, convertV4MiniflareOptions } from "miniflare"

export async function localCatalogue() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-12-01",
      modules: true,
      durableObjects: {
        CATALOGUE: { className: "Catalogue", useSQLite: true },
      },
      script: `import { DurableObject } from "cloudflare:workers"
      export class Catalogue extends DurableObject {
        apply(statements) {
          for (const statement of statements) this.ctx.storage.sql.exec(statement)
        }
        query(sql) {
          const cursor = this.ctx.storage.sql.exec(sql)
          const results = cursor.toArray()
          return { results, meta: { rows_read: cursor.rowsRead } }
        }
      }
      export default {fetch() {return new Response(null, {status: 404})}}`,
    }),
  )
  const ns = await mf.getDurableObjectNamespace("CATALOGUE")
  const db = ns.get(ns.idFromName("abhyas"))
  return {
    apply: (statements) => db.apply(statements),
    query: (sql) => db.query(sql),
    rows: async (sql) => (await db.query(sql)).results,
    close: () => mf.dispose(),
  }
}
