import { Schema } from "effect"

const common = {
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  required: Schema.Boolean,
}
export const formField = Schema.Union([
  Schema.Struct({ ...common, kind: Schema.Literal("text") }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal("choice"),
    options: Schema.NonEmptyArray(Schema.NonEmptyString),
  }),
])
const strict = { onExcessProperty: "error" }
const parse = Schema.decodeUnknownSync(Schema.Array(formField), strict)

export function form(supported, required = {}) {
  const allowed = new Set(supported)
  let current
  function publish(input) {
    const fields = parse(input)
    for (const [id, kind] of Object.entries(required)) {
      const configured = fields.find((f) => f.id === id)
      if (!configured?.required || configured.kind !== kind)
        throw new Error(
          `This action requires ${id} as a required ${kind} field`,
        )
    }
    const ids = new Set()
    const answers = fields.map((field) => {
      if (!allowed.has(field.kind))
        throw new Error("Site needs a " + field.kind + " control")
      if (ids.has(field.id)) throw new Error("Duplicate field ID")
      ids.add(field.id)
      const type =
        field.kind === "choice"
          ? Schema.Literals(field.options)
          : Schema.NonEmptyString
      return [field.id, field.required ? type : Schema.optionalKey(type)]
    })
    current = {
      form: { revision: crypto.randomUUID(), fields },
      decode: Schema.decodeUnknownSync(
        Schema.Struct(Object.fromEntries(answers)),
        strict,
      ),
    }
  }
  return {
    publish,
    open: () => structuredClone(current.form),
    submit({ revision, answers }) {
      if (revision !== current.form.revision)
        return { status: "changed", form: structuredClone(current.form) }
      return { status: "accepted", answers: current.decode(answers) }
    },
  }
}
