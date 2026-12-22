import { mkdirSync, writeFileSync } from "node:fs"
import { Schema, SchemaRepresentation } from "effect"
import type { Rpc } from "effect/rpc"
import { sites } from "./sites.ts"

type Contract = { readonly requests: ReadonlyMap<string, Rpc.AnyWithProps> }

function source(schema: Schema.Top) {
  const doc = SchemaRepresentation.toCodeDocument(
    SchemaRepresentation.toRepresentations([Schema.toType(schema).ast]),
  )
  if (
    doc.artifacts.length ||
    doc.references.nonRecursives.length ||
    Object.keys(doc.references.recursives).length
  ) {
    throw new Error("This experiment supports inline schemas only")
  }
  return doc.codes[0].Type
}

function generate(
  name: string,
  modules: Record<string, { readonly api: Contract }>,
) {
  const sdk = ["export interface Site {"]
  const test = [
    'import { Effect } from "effect"',
    'import { RpcTest } from "effect/rpc"',
    'import { sites } from "../sites.ts"',
    `import type { Site } from "./${name}.js"`,
  ]
  const clients: string[] = []
  const methods = []
  for (const [key, { api: contract }] of Object.entries(modules)) {
    const alias = JSON.stringify(key)
    const client = `client${clients.length}`
    const module = `sites[${JSON.stringify(name)}][${alias}]`
    clients.push(
      `  const ${client} = yield* RpcTest.makeClient(${module}.api).pipe(Effect.provide(${module}.handlers))`,
    )
    sdk.push(`  readonly ${alias}: {`)
    methods.push(`    ${alias}: {`)
    for (const [tag, rpc] of contract.requests) {
      if (rpc.errorSchema !== Schema.Never)
        throw new Error("Unhandled error schema")
      const input = rpc.payloadSchema === Schema.Void ? "" : "input"
      const param = input ? `input: ${source(rpc.payloadSchema)}` : ""
      const method = JSON.stringify(tag)
      sdk.push(`    ${method}(${param}): Promise<${source(rpc.successSchema)}>`)
      methods.push(
        `      ${method}: (${input}) => Effect.runPromise(${client}[${method}](${input})),`,
      )
    }
    sdk.push("  }")
    methods.push("    },")
  }
  sdk.push("}")
  test.push(
    "export const client = Effect.gen(function* () {",
    ...clients,
    "  return {",
    ...methods,
    "  } satisfies Site",
    "})",
  )
  writeFileSync(`generated/${name}.d.ts`, sdk.join("\n") + "\n")
  writeFileSync(`generated/${name}.test-client.ts`, test.join("\n") + "\n")
}

mkdirSync("generated", { recursive: true })
for (const [name, modules] of Object.entries(sites)) generate(name, modules)
