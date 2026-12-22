import { createServer } from "vite"
import { compile } from "./contracts.mjs"
import { fileURLToPath } from "node:url"

export async function start(root) {
  const vite = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: {
      middlewareMode: true,
      hmr: false,
      watch: { awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 10 } },
    },
    optimizeDeps: { noDiscovery: true },
  })
  const tables = new Map()
  let active
  async function current() {
    const { default: source } =
      await vite.environments.ssr.runner.import("/pakshi.config.ts")
    if (!active || source !== active.source)
      active = { source, ...compile(source) }
    return active
  }

  async function connect() {
    const { contracts, revision } = await current()
    async function check() {
      if (revision !== (await current()).revision)
        throw new Error("Schema changed. Refresh the site client.")
    }
    const data = {}
    for (const [collection, { entries, encode, decode }] of contracts) {
      if (!tables.has(collection)) tables.set(collection, new Map())
      const rows = tables.get(collection)
      const read = (id) => {
        const row = rows.get(id)
        if (!row) return null
        const fields = Object.fromEntries(
          entries.map(([name, f]) => [name, row[f.key]]),
        )
        return { id, version: 1, ...decode(fields) }
      }
      data[collection] = {
        async get(id) {
          await check()
          return read(id)
        },
        async create(input) {
          await check()
          const fields = encode(input)
          const row = Object.fromEntries(
            entries.map(([name, f]) => [f.key, fields[name]]),
          )
          const id = crypto.randomUUID()
          rows.set(id, row)
          return read(id)
        },
      }
    }
    return { data }
  }

  return {
    connect,
    async docs() {
      const { contracts } = await current()
      const lines = []
      for (const [collection, { documentation }] of contracts) {
        for (const field of documentation) {
          lines.push(
            `${collection}.${field.name} (${field.type}) ${field.description}`,
          )
        }
      }
      return lines.join("\n")
    },
    async jsonSchema(collection) {
      return (await current()).contracts.get(collection).jsonSchema
    },
    card: () => vite.environments.ssr.runner.import("/src/card.ts"),
    close: () => vite.close(),
  }
}

if (import.meta.main) {
  const host = await start(fileURLToPath(new URL("./example", import.meta.url)))
  try {
    console.log(await host.docs())
  } finally {
    await host.close()
  }
}
