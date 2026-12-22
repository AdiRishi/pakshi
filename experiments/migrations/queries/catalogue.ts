import type { D1Database } from "@cloudflare/workers-types"
import {
  column,
  courses,
  type Where,
  type Course,
  type CourseIndex,
} from "./schema.ts"

type Cursor = { startsAt: number; id: number }
type Query = {
  where: Where
  orderBy: { startsAt: "asc" | "desc" }
  include?: { instructor: true }
  limit: number
  cursor?: Cursor
}
type WithInstructor = Course & { instructor: { id: number; name: string } }
type Row = Omit<Course, "published" | "startsAt"> & {
  published: number
  startsAt: number
  instructorName: string | null
}
type Page<T> = { items: T[]; nextCursor: Cursor | null }
export type Observation = {
  sql: string
  values: (string | number)[]
  candidate: CourseIndex
  filters: string[]
  direction: "ASC" | "DESC"
  rowsRead: number
  ids: number[]
}

export function createSite(db: D1Database, observe?: (o: Observation) => void) {
  function list(
    q: Query & { include: { instructor: true } },
  ): Promise<Page<WithInstructor>>
  function list(q: Query): Promise<Page<Course>>
  async function list(q: Query): Promise<Page<Course>> {
    if (!Number.isSafeInteger(q.limit) || q.limit < 1 || q.limit > 100)
      throw new RangeError("Expected a page of 1 to 100 courses")
    for (const [key, value] of Object.entries(q.where)) {
      if (!Object.hasOwn(courses.fields, key))
        throw new TypeError("Unknown course filter")
      if (value === undefined)
        throw new TypeError(
          "Omit optional filters explicitly instead of passing undefined",
        )
    }
    const equalities: (keyof Where)[] = []
    const values: (string | number)[] = []
    for (const key of ["instructor", "published", "title"] as const) {
      const value = q.where[key]
      if (value === undefined) continue
      equalities.push(key)
      values.push(typeof value === "boolean" ? Number(value) : value)
    }
    const filters = equalities.map(
      (key) => `c.${column(key, courses.fields[key])} = ?`,
    )
    const direction = q.orderBy.startsAt === "asc" ? "ASC" : "DESC"
    if (q.where.startsAt) {
      filters.push("c.starts_at >= ?")
      values.push(q.where.startsAt.gte.getTime())
    }
    if (q.cursor) {
      filters.push(
        `(c.starts_at,c.id) ${direction === "ASC" ? ">" : "<"} (?,?)`,
      )
      values.push(q.cursor.startsAt, q.cursor.id)
    }
    const include = q.include?.instructor
    const sql = `SELECT c.id AS id, c.title AS title, c.instructor_id AS instructorId,
        c.published AS published, c.starts_at AS startsAt,
        ${include ? "i.name" : "NULL"} AS instructorName
      FROM courses c ${include ? "JOIN instructors i ON c.instructor_id = i.id" : ""}
      ${filters.length ? "WHERE " + filters.join(" AND ") : ""}
      ORDER BY c.starts_at ${direction}, c.id ${direction} LIMIT ?`
    values.push(q.limit + 1)
    const { results, meta } = await db
      .prepare(sql)
      .bind(...values)
      .all<Row>()
    const candidate: CourseIndex = [...equalities, "startsAt"]
    observe?.({
      candidate,
      filters: Object.keys(q.where),
      direction,
      sql,
      values,
      rowsRead: meta.rows_read,
      ids: results.map((r) => r.id),
    })
    const items = results
      .slice(0, q.limit)
      .map(
        ({ id, title, published, startsAt, instructorId, instructorName }) => {
          const course = {
            id,
            title,
            published: Boolean(published),
            startsAt: new Date(startsAt),
            instructorId,
          }
          return instructorName === null
            ? course
            : {
                ...course,
                instructor: { id: instructorId, name: instructorName },
              }
        },
      )
    const last = results[q.limit - 1]
    return {
      items,
      nextCursor:
        results.length > q.limit
          ? { startsAt: last.startsAt, id: last.id }
          : null,
    }
  }
  return { data: { courses: { list } } }
}
