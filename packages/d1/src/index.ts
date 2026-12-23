import type { D1Database } from "@cloudflare/workers-types";

interface TableSetup {
  readonly statements: readonly string[];
  readonly table: string;
  readonly previousConstraint: string;
  readonly nextConstraint: string;
}

/** Replace a constraint without changing the columns or the referenced table name. */
export async function initializeWithConstraintChange(
  db: Pick<D1Database, "prepare" | "batch">,
  { statements, table, previousConstraint, nextConstraint }: TableSetup,
) {
  const previous = await db
    .prepare(`SELECT sql FROM sqlite_schema
    WHERE type='table' AND name=? AND instr(sql, ?) > 0`)
    .bind(table, previousConstraint)
    .first<string>("sql");
  const setup = statements.map((sql) => db.prepare(sql));
  if (previous) {
    const known = new Set(statements.map((statement) => statement.replace(" IF NOT EXISTS", "")));
    const dependencies = await db
      .prepare(`SELECT sql FROM sqlite_schema WHERE tbl_name=? AND type IN ('index','trigger')
        AND sql IS NOT NULL`)
      .bind(table)
      .all<{ sql: string }>();
    if (
      !known.has(previous.replace(previousConstraint, nextConstraint)) ||
      dependencies.results.some(({ sql }) => !known.has(sql))
    )
      throw new Error(`Cannot rebuild ${table} with a different schema.`);
    const unsafe = await db
      .prepare(`SELECT 1 FROM sqlite_schema s, pragma_foreign_key_list(s.name) f
      WHERE s.type='table' AND f."table"=? COLLATE NOCASE AND f.on_delete != 'NO ACTION' LIMIT 1`)
      .bind(table)
      .first();
    if (unsafe) throw new Error(`Cannot rebuild ${table} with dependent delete actions.`);

    // Deferred foreign keys still run delete actions. Reinsert under the original
    // name so SQLite resolves outstanding references before the batch commits.
    const name = table.replaceAll('"', '""');
    setup.unshift(
      db.prepare("PRAGMA defer_foreign_keys=ON"),
      db.prepare(`CREATE TABLE "${name}_before_constraint_change" AS SELECT * FROM "${name}"`),
      db.prepare(`DROP TABLE "${name}"`),
    );
    setup.push(
      db.prepare(`INSERT INTO "${name}" SELECT * FROM "${name}_before_constraint_change"`),
      db.prepare(`DROP TABLE "${name}_before_constraint_change"`),
    );
  }
  await db.batch(setup);
}
