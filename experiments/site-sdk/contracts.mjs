import { formField } from "./dynamic-form.mjs"
import { Schema, SchemaRepresentation } from "effect"

const kinds = {
  text: Schema.String,
  boolean: Schema.Boolean,
  datetime: Schema.DateFromString,
}
const strict = { onExcessProperty: "error" }

function typeSource(shape) {
  const doc = SchemaRepresentation.toCodeDocument(
    SchemaRepresentation.toRepresentations([Schema.toType(shape).ast]),
  )
  return doc.codes[0].Type
}

const names = Object.fromEntries(
  Object.entries(kinds).map(([name, schema]) => [
    name,
    typeSource(schema).replace("globalThis.", ""),
  ]),
)

export function publicTypes() {
  return `export type FieldValues = ${typeSource(Schema.Struct(kinds))}\nexport type FormField = ${typeSource(formField)}\n`
}

const field = Schema.Struct({
  key: Schema.String,
  kind: Schema.Literals(Object.keys(kinds)),
  description: Schema.String,
})
const configSchema = Schema.Struct({
  collections: Schema.Record(
    Schema.String,
    Schema.Struct({ fields: Schema.Record(Schema.String, field) }),
  ),
})
const parseConfig = Schema.decodeUnknownSync(configSchema, strict)

export function compile(config) {
  const { collections } = parseConfig(config)
  const contracts = new Map()
  const wireShape = []
  for (const [collection, definition] of Object.entries(collections)) {
    const entries = Object.entries(definition.fields)
    const keys = new Set()
    const fields = entries.map(([name, { kind, key, description }]) => {
      if (["id", "version"].includes(name))
        throw new Error(`Reserved field ${collection}.${name}`)
      if (keys.has(key))
        throw new Error(`Duplicate field key ${collection}.${key}`)
      keys.add(key)
      wireShape.push([collection, name, key, kind])
      return [name, kinds[kind].annotate({ description })]
    })
    const schema = Schema.Struct(Object.fromEntries(fields))
    contracts.set(collection, {
      entries,
      encode: Schema.encodeSync(schema, strict),
      decode: Schema.decodeUnknownSync(schema, strict),
      documentation: entries.map(([name, field]) => ({
        name,
        type: names[field.kind],
        description: field.description,
      })),
      jsonSchema: Schema.toJsonSchemaDocument(schema, strict).schema,
    })
  }
  return { contracts, revision: JSON.stringify(wireShape) }
}

if (import.meta.main) process.stdout.write(publicTypes())
