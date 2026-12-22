type Course = {
  id: string
  version: number
  title: string
  price: number
  status: "draft" | "published"
}

type Patch = Partial<Omit<Course, "id" | "version">>
type Write = { ifVersion: Course["version"]; changes: Patch }
type Failure = { status: "missing" } | { status: "conflict"; current: Course }
type Result = { status: "saved"; record: Course } | Failure

type QueryOne = (
  sql: string,
  values: (string | number)[],
) => Promise<Course | null>
const columns = "id, version, title, price, status"

export function courseRecords(one: QueryOne) {
  function get(id: string) {
    return one(`SELECT ${columns} FROM courses WHERE id = ?`, [id])
  }

  async function failure(id: string): Promise<Failure> {
    const current = await get(id)
    return current ? { status: "conflict", current } : { status: "missing" }
  }

  async function update(
    id: string,
    { ifVersion, changes }: Write,
  ): Promise<Result> {
    const entries = Object.entries(changes)
    if (!entries.length) throw new TypeError("Expected at least one change")
    for (const [key, value] of entries) {
      if (!["title", "price", "status"].includes(key) || value === undefined)
        throw new TypeError("Invalid course patch")
    }
    const assignments = entries.map(([key]) => key + " = ?")
    const record = await one(
      `UPDATE courses SET ${assignments.join(", ")}, version = version + 1
       WHERE id = ? AND version = ? RETURNING ${columns}`,
      [...entries.map(([, value]) => value), id, ifVersion],
    )
    return record ? { status: "saved", record } : failure(id)
  }

  async function remove(id: string, { ifVersion }: Pick<Write, "ifVersion">) {
    const deleted = await one(
      `DELETE FROM courses WHERE id = ? AND version = ? RETURNING ${columns}`,
      [id, ifVersion],
    )
    return deleted ? ({ status: "deleted" } as const) : failure(id)
  }
  return { get, update, remove }
}
