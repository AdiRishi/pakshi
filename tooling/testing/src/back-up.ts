import type { openObject } from "./site-object.ts";

/**
 * Copies the site's database, and gives back what puts the copy in its place. `except` names the tables
 * of whoever is outside, such as a bank, who remembers everything.
 */
export async function backUpSite(
  inObject: ReturnType<typeof openObject>,
  now: () => number,
  except: readonly string[],
  afterwards: readonly string[],
) {
  const takenAt = now();
  const saved = await inObject(({ sql }) =>
    sql
      .exec<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'
          AND name NOT LIKE 'pakshi\\_folded\\_%' ESCAPE '\\'`,
      )
      .toArray()
      .filter(({ name }) => !except.includes(name))
      .map(({ name }) => ({ name, rows: sql.exec(`SELECT * FROM "${name}"`).toArray() })),
  );
  return () =>
    inObject((storage) =>
      storage.transactionSync(() => {
        const { sql } = storage;
        sql.exec("PRAGMA defer_foreign_keys = 1");
        // Deleting a parent can cascade into a child table restored earlier.
        for (const { name } of saved) sql.exec(`DELETE FROM "${name}"`);
        for (const { name, rows } of saved) {
          for (const row of rows) {
            const columns = Object.keys(row).map((column) => `"${column}"`);
            sql.exec(
              `INSERT INTO "${name}" (${columns.join(", ")})
                VALUES (${columns.map(() => "?").join(", ")})`,
              ...Object.values(row),
            );
          }
        }
        sql.exec(
          "INSERT INTO pakshi_restores VALUES (?, ?, ?)",
          crypto.randomUUID(),
          takenAt,
          now(),
        );
        for (const statement of afterwards) sql.exec(statement);
      }),
    );
}
