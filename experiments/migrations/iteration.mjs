import assert from "node:assert/strict"
import { localD1 } from "./databases.mjs"

// The fixture uses stable field identifiers, independent of TypeScript names.
const original = { title: "f1", instructor: "f2" }
const final = { title: "f1", teacher: "f2", summary: "f3" }
const drafts = Array.from({ length: 40 }, (_, i) => {
  const draft = { title: "f1", tutor: "f2", trial: "draft" + i }
  return [
    { title: "f1", tutor: "f2" },
    draft,
    { title: "f1", trial: draft.trial },
    draft,
    original,
  ]
}).flat()

async function store(kind) {
  const db = await localD1()
  const documents = kind === "documents"
  await db.apply([
    documents
      ? "CREATE TABLE courses (id INTEGER PRIMARY KEY, body TEXT NOT NULL DEFAULT '{}')"
      : "CREATE TABLE courses (id INTEGER PRIMARY KEY, f1 TEXT, f2 TEXT)",
    "INSERT INTO courses(id) VALUES (1)",
  ])
  const retained = new Set(Object.values(original))
  return {
    async use(fields) {
      if (!documents) {
        for (const field of Object.values(fields)) {
          if (retained.has(field)) continue
          await db.apply([`ALTER TABLE courses ADD COLUMN ${field} TEXT`])
          retained.add(field)
        }
      }
      return {
        async edit(name, value) {
          const field = fields[name]
          assert.ok(field)
          const change = documents
            ? `body=json_set(body, '$.${field}', ?)`
            : `${field}=?`
          await db.batch([
            { sql: `UPDATE courses SET ${change} WHERE id=1`, values: [value] },
          ])
        },
        async read() {
          const [row] = await db.rows("SELECT * FROM courses WHERE id=1")
          const data = documents ? JSON.parse(row.body) : row
          return Object.fromEntries(
            Object.entries(fields).map(([key, field]) => [
              key,
              data[field] ?? null,
            ]),
          )
        },
      }
    },
    columns: async () => (await db.rows("PRAGMA table_info(courses)")).length,
    storedTrials: async () => {
      const [row] = await db.rows("SELECT * FROM courses WHERE id=1")
      const data = documents ? JSON.parse(row.body) : row
      return Object.keys(data).filter((id) => id.startsWith("draft")).length
    },
    close: db.close,
  }
}

for (const kind of ["columns", "documents"]) {
  for (const [environment, edits] of [
    ["development", drafts],
    ["release", []],
  ]) {
    const db = await store(kind)
    try {
      const first = await db.use(original)
      await first.edit("title", "First aid")
      await first.edit("instructor", "Asha")
      const initialColumns = await db.columns()
      for (const [i, fields] of edits.entries()) {
        const current = await db.use(fields)
        if ("trial" in fields) await current.edit("trial", "Test " + i)
        if (!Object.values(fields).includes("f2")) {
          await current.edit("title", "Edited while instructor hidden")
        }
        const course = await current.read()
        if (fields.tutor) assert.equal(course.tutor, "Asha")
        if (fields.instructor) assert.equal(course.instructor, "Asha")
      }
      if (environment === "development") {
        assert.equal(
          (await first.read()).title,
          "Edited while instructor hidden",
        )
      }
      const next = await db.use(final)
      await next.edit("summary", "A practical course")
      await first.edit("title", "Workplace first aid")
      assert.deepEqual(await next.read(), {
        title: "Workplace first aid",
        teacher: "Asha",
        summary: "A practical course",
      })
      assert.deepEqual(await first.read(), {
        title: "Workplace first aid",
        instructor: "Asha",
      })
      const storedTrials = await db.storedTrials()
      if (environment === "release") assert.equal(storedTrials, 0)
      console.log({
        kind,
        environment,
        draftEdits: edits.length,
        extraColumns: (await db.columns()) - initialColumns,
        storedTrials,
      })
    } finally {
      await db.close()
    }
  }
}
