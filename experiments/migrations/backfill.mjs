export async function planBatch(db, directory, site) {
  const courses = await db.rows(
    "SELECT id, version, instructor_name FROM courses WHERE instructor_id IS NULL ORDER BY id LIMIT 2",
  )
  if (!courses.length) return { kind: "complete" }
  const matches = await site.matchInstructors(
    courses.map((row) => row.instructor_name),
    directory,
  )
  if (!Array.isArray(matches) || matches.length !== courses.length)
    throw new Error("Expected one result per course")
  const changes = []
  for (const [index, course] of courses.entries()) {
    const instructorId = matches[index]
    if (instructorId === null) return { kind: "review", courseId: course.id }
    if (!directory.some(({ id }) => id === instructorId))
      throw new Error("Unknown instructor")
    changes.push({ courseId: course.id, version: course.version, instructorId })
  }
  return { kind: "batch", changes }
}

export function applyBatch(db, changes) {
  return db.batch(
    changes.map(({ courseId, version, instructorId }) => ({
      sql: `UPDATE courses SET instructor_id = ?, version = version + 1
          WHERE id = ? AND version = ? AND instructor_id IS NULL`,
      values: [instructorId, courseId, version],
    })),
  )
}
