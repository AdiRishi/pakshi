export const schema = [
  `CREATE TABLE classes (
    id TEXT PRIMARY KEY NOT NULL,
    remaining INTEGER NOT NULL CHECK (remaining >= 0),
    version INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE decisions (
    class_id TEXT NOT NULL REFERENCES classes(id),
    request_id TEXT NOT NULL,
    student TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    outcome TEXT NOT NULL CHECK (outcome IN ('reserved','full')),
    base_version INTEGER NOT NULL,
    PRIMARY KEY (class_id,request_id)
  )`,
]

export const decision = `SELECT student,quantity,outcome FROM decisions
  WHERE class_id = ? AND request_id = ?`

export const summary = `SELECT remaining,version,
  (SELECT coalesce(sum(quantity),0) FROM decisions WHERE class_id = classes.id
    AND outcome = 'reserved') AS reserved
  FROM classes WHERE id = ?`

export function result(row, request) {
  if (!row) return "missing"
  if (row.student !== request.student || row.quantity !== request.quantity)
    return "key-conflict"
  return row.outcome
}

export const adjust = `UPDATE classes
  SET remaining = remaining + ?, version = version + 1
  WHERE id = ? AND remaining >= ?`

export async function reserve(db, request) {
  const { classId, key, student, quantity } = request
  const decide = db
    .prepare(
      `INSERT INTO decisions
      (class_id,request_id,student,quantity,outcome,base_version)
    SELECT id, ?, ?, ?, CASE WHEN remaining >= ? THEN 'reserved' ELSE 'full' END, version
    FROM classes WHERE id = ?
    ON CONFLICT(class_id,request_id) DO NOTHING`,
    )
    .bind(key, student, quantity, quantity, classId)
  // A replay finds the original decision, but its version was already consumed.
  const apply = db
    .prepare(
      adjust +
        `
    AND version = (SELECT base_version FROM decisions
      WHERE class_id = ? AND request_id = ? AND outcome = 'reserved')`,
    )
    .bind(-quantity, classId, quantity, classId, key)
  const read = db.prepare(decision).bind(classId, key)
  const [, , receipt] = await db.batch([decide, apply, read])
  return result(receipt.results[0], request)
}
