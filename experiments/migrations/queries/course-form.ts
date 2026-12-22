import type { courseRecords } from "./edits.ts"

type Courses = ReturnType<typeof courseRecords>
type Course = NonNullable<Awaited<ReturnType<Courses["get"]>>>
type Draft = Partial<Pick<Course, "title" | "price">>

export function courseForm(courses: Courses) {
  async function save(original: Course, submitted: Draft) {
    const changes: Draft = {}
    if (submitted.title !== undefined && submitted.title !== original.title)
      changes.title = submitted.title
    if (submitted.price !== undefined && submitted.price !== original.price)
      changes.price = submitted.price

    if (original.status !== "draft") return { status: "closed" } as const
    if (!Object.keys(changes).length) return { status: "unchanged" } as const

    const first = await courses.update(original.id, {
      ifVersion: original.version,
      changes,
    })
    if (first.status !== "conflict") return first

    const { current } = first
    if (current.status !== "draft") return { status: "closed" } as const
    for (const key of ["title", "price"] as const) {
      if (changes[key] === undefined) continue
      if (changes[key] === current[key]) delete changes[key]
      else if (original[key] !== current[key]) return first
    }
    if (!Object.keys(changes).length) return { status: "unchanged" } as const
    // Equal values can hide a change followed by a deliberate reversal.
    if (current.version !== original.version + 1) return first
    return courses.update(original.id, { ifVersion: current.version, changes })
  }

  return { save }
}
