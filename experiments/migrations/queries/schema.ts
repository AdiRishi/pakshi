type Field = "text" | "datetime" | "boolean" | { reference: string }
type Fields = Record<string, Field>
type Index<K> = readonly [...K[], K]

export function collection<const F extends Fields>({
  fields,
  indexes = [],
}: {
  fields: F
  indexes?: readonly Index<keyof NoInfer<F> & string>[]
}) {
  return { fields, indexes }
}

export const courses = collection({
  fields: {
    title: "text",
    instructor: { reference: "instructors" },
    published: "boolean",
    startsAt: "datetime",
  },
  indexes: [["instructor", "published", "startsAt"]],
})

type CourseFields = typeof courses.fields
export type CourseIndex = (typeof courses.indexes)[number]
type Value<F extends Field> = F extends "datetime"
  ? Date
  : F extends "text"
    ? string
    : F extends "boolean"
      ? boolean
      : number
export type Course = { id: number } & {
  [
    K in keyof CourseFields as CourseFields[K] extends { reference: string }
      ? `${K}Id`
      : K
  ]: Value<CourseFields[K]>
}
export type Where = {
  [K in keyof CourseFields]?: CourseFields[K] extends "datetime"
    ? { gte: Date }
    : Value<CourseFields[K]>
}

export function column(key: string, field: Field) {
  const name = key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())
  return typeof field === "object" ? name + "_id" : name
}

export function createIndex(index: CourseIndex) {
  const columns = [
    ...index.map((key) => column(key, courses.fields[key])),
    "id",
  ]
  return `CREATE INDEX courses_${columns.join("_")} ON courses(${columns.join(", ")})`
}
