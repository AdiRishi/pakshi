import { localD1 } from "../databases.mjs"
import { type CourseIndex, createIndex, column, courses } from "./schema.ts"
import type { createSite } from "./catalogue.ts"

export async function sample(indexes: readonly CourseIndex[]) {
  const db = await localD1()
  try {
    const columns = Object.entries(courses.fields).map(([key, type]) => {
      const sqlType = type === "text" ? "TEXT" : "INTEGER"
      const reference =
        typeof type === "object" ? ` REFERENCES ${type.reference}(id)` : ""
      return `${column(key, type)} ${sqlType} NOT NULL${reference}`
    })
    await db.apply([
      "CREATE TABLE instructors(id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
      "WITH RECURSIVE ns(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM ns WHERE i<99) INSERT INTO instructors SELECT i,'Teacher '||i FROM ns",
      `CREATE TABLE courses(id INTEGER PRIMARY KEY, ${columns.join(",")})`,
      `WITH RECURSIVE ns(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM ns WHERE i<10000)
      INSERT INTO courses(id,title,instructor_id,published,starts_at)
      SELECT i,'Course '||i,i%100,i%3!=0,1798761600000+((i-1)/200)*86400000 FROM ns`,
      ...indexes.map(createIndex),
    ])
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}

export function upcoming(
  site: ReturnType<typeof createSite>,
  instructor?: number,
) {
  return site.data.courses.list({
    where: {
      ...(instructor === undefined ? {} : { instructor }),
      published: true,
      startsAt: { gte: new Date("2027-01-01") },
    },
    orderBy: { startsAt: "asc" },
    include: { instructor: true },
    limit: 10,
  })
}
