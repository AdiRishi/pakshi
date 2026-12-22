import assert from "node:assert/strict"
import { localD1 } from "./databases.mjs"

import { localCatalogue } from "./catalogue-object.mjs"

for (const [label, open] of [
  ["D1", localD1],
  ["One Durable Object for Abhyas", localCatalogue],
]) {
  console.log(label)
  const db = await open()
  try {
    await db.apply([
      "CREATE TABLE courses (id INTEGER PRIMARY KEY, title TEXT NOT NULL, instructor_id INTEGER NOT NULL, published INTEGER NOT NULL, starts_at INTEGER NOT NULL)",
      "CREATE TABLE records (id INTEGER PRIMARY KEY, collection TEXT NOT NULL, body TEXT NOT NULL)",
      `WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n < 10000)
     INSERT INTO courses SELECT n, 'Course ' || n, n % 100, n % 3 != 0, 10000 - n FROM ids`,
      `INSERT INTO records SELECT id, 'courses', json_object('title',title,'instructor_id',instructor_id,
      'published',published,'starts_at',starts_at) FROM courses`,
    ])
    const columns = `SELECT id, title FROM courses WHERE instructor_id=7 AND published=1
    ORDER BY starts_at, id LIMIT 10`
    const json = `SELECT id, json_extract(body,'$.title') AS title FROM records
    WHERE collection='courses' AND json_extract(body,'$.instructor_id')=7
    AND json_extract(body,'$.published')=1
    ORDER BY json_extract(body,'$.starts_at'), id LIMIT 10`
    async function read(label, sql) {
      const plan = await db.rows("EXPLAIN QUERY PLAN " + sql)
      const { results, meta } = await db.query(sql)
      assert.deepEqual(
        results.map(({ id }) => id),
        [9907, 9707, 9607, 9407, 9307, 9107, 9007, 8807, 8707, 8507],
      )
      console.log(
        label,
        plan.map(({ detail }) => detail),
        "rows read:",
        meta.rows_read,
      )
      return results
    }
    const expected = await read("Columns", columns)
    assert.deepEqual(await read("JSON", json), expected)
    await db.apply([
      "CREATE INDEX by_teacher ON courses(instructor_id, published, starts_at, id)",
      `CREATE INDEX json_by_teacher ON records(collection, json_extract(body,'$.instructor_id'),
      json_extract(body,'$.published'), json_extract(body,'$.starts_at'), id)`,
    ])
    assert.deepEqual(await read("Indexed columns", columns), expected)
    assert.deepEqual(await read("Indexed JSON", json), expected)
  } finally {
    await db.close()
  }
}
