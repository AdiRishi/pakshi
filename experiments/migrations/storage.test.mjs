import assert from "node:assert/strict"
import test from "node:test"
import { localD1, localPostgres } from "./databases.mjs"
import { courseModel } from "./storage.mjs"

const models = ["columns", "document", "mixed", "grouped"]

async function edit(db, engine, table, statement) {
  if (engine === "d1") {
    const code = await db.rows("EXPLAIN " + statement)
    const { meta } = await db.query(statement)
    return {
      plannedIndexInserts: code.filter((x) => x.opcode === "IdxInsert").length,
      rowsWritten: meta.rows_written,
    }
  }
  const counters = async () =>
    (
      await db.rows(
        `SELECT n_tup_upd, n_tup_hot_upd FROM pg_stat_xact_user_tables WHERE relname='${table}'`,
      )
    )[0]
  await db.rows("BEGIN")
  const before = await counters()
  await db.rows(statement)
  const after = await counters()
  await db.rows("COMMIT")
  return {
    updates: after.n_tup_upd - before.n_tup_upd,
    hot: after.n_tup_hot_upd - before.n_tup_hot_upd,
  }
}

for (const [engine, open] of [
  ["d1", localD1],
  ["postgres", localPostgres],
]) {
  for (const model of models) {
    test(`${engine} ${model}: existing courses, links, and old writers survive an upgrade`, async (t) => {
      const db = await open()
      t.after(() => db.close())
      const c = courseModel(engine, model)
      await db.apply([
        "CREATE TABLE instructors(id integer PRIMARY KEY, name text NOT NULL)",
        "WITH RECURSIVE ids(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM ids WHERE n<99) INSERT INTO instructors SELECT n,'Teacher ' || n FROM ids",
        ...c.create,
      ])
      if (engine === "postgres") await db.rows("ANALYZE " + c.table)
      const plan = await db.rows(
        (engine === "d1" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ") + c.catalogue,
      )
      const report = {
        engine,
        model,
        usesCatalogueIndex: JSON.stringify(plan).includes(c.table + "_list"),
      }
      const expected = [
        9907, 9707, 9607, 9407, 9307, 9107, 9007, 8807, 8707, 8507,
      ].map((id) => ({
        course_id: id,
        course_title: "Course " + id,
        instructor_name: "Teacher 7",
      }))
      assert.deepEqual(await db.rows(c.catalogue), expected)
      assert.equal(Number((await db.rows(c.feeTotal))[0].fees), 100006667)
      await assert.rejects(db.rows(c.duplicateSlug), /unique/i)
      await assert.rejects(db.rows(c.badInstructor), /foreign key/i)
      if (c.newSummary.length) await db.apply(c.newSummary)
      await db.apply([c.addSummary])
      report.title = await edit(db, engine, c.table, c.editTitle)
      assert.deepEqual(await db.rows(c.checkSummary), [{ summary: "Two days" }])

      const file = async () =>
        (await db.rows(`SELECT pg_relation_filenode('${c.table}') AS file`))[0]
          .file
      const oldFile = engine === "postgres" && (await file())
      await db.apply([c.addReviewer])
      if (engine === "postgres")
        report.reviewerChangedFile = oldFile !== (await file())
      await db.apply([c.setReviewer, c.indexTitle])
      report.summaryAfterTitleIndex = await edit(
        db,
        engine,
        c.table,
        c.updateSummary,
      )
      assert.deepEqual(await db.rows(c.checkSummary), [{ summary: "One day" }])
      assert.deepEqual(await db.rows(c.checkReviewer), [{ reviewer: 23 }])
      expected[0].course_title = "Edited"
      assert.deepEqual(await db.rows(c.catalogue), expected)
      console.log(JSON.stringify(report))
    })
  }
}
