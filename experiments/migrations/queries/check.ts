import { createSite, type Observation } from "./catalogue.ts"
import { courses, type CourseIndex } from "./schema.ts"
import { sample, upcoming } from "./sample.ts"

export async function check(
  indexes: readonly CourseIndex[],
  run: (site: ReturnType<typeof createSite>) => Promise<void>,
) {
  const db = await sample(indexes)
  const observed: Observation[] = []
  try {
    await run(createSite(db.binding, (o) => observed.push(o)))
  } finally {
    await db.close()
  }
  const suggestions = new Map<
    string,
    { index: CourseIndex; before: number; after: number; query: string }
  >()
  for (const o of observed) {
    const key = o.candidate.join(",")
    if (indexes.some((i) => i.join(",") === key) || suggestions.has(key))
      continue
    const scratch = await sample([...indexes, o.candidate])
    try {
      const { results, meta } = await scratch.binding
        .prepare(o.sql)
        .bind(...o.values)
        .all<{ id: number }>()
      if (
        results.length !== o.ids.length ||
        results.some((r, i) => r.id !== o.ids[i])
      )
        throw new Error("Candidate changed the results")
      if (meta.rows_read < o.rowsRead) {
        suggestions.set(key, {
          index: o.candidate,
          before: o.rowsRead,
          after: meta.rows_read,
          query: `courses.list · filters ${o.filters.join(", ") || "none"} · order startsAt ${o.direction.toLowerCase()}`,
        })
      }
    } finally {
      await scratch.close()
    }
  }
  return { observed: observed.length, suggestions: [...suggestions.values()] }
}

if (import.meta.main) {
  const result = await check(courses.indexes, async (site) => {
    await upcoming(site, 7)
    await upcoming(site)
  })
  console.log(
    `Checked ${result.observed} course queries on local D1 sample data.`,
  )
  for (const { query, index, before, after } of result.suggestions) {
    console.log(query)
    console.log(`Consider adding ${JSON.stringify(index)} to courses.indexes.`)
    console.log(
      `Rows read in this sample fell from ${before} to ${after}. No project files or live data changed.`,
    )
  }
}
