import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

import * as Predicate from "effect/Predicate";

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
function literal(value: SQLOutputValue) {
  if (!Predicate.isString(value)) return String(value ?? "NULL");
  const text = `'${value.replaceAll("'", "''")}'`;
  return value.includes("\n") ? `replace(${text.replaceAll("\n", "\\n")},'\\n',char(10))` : text;
}

/** A database as SQL, in the form that D1's export had on 25 Dec 2026. */
export function exportOf(sql: DatabaseSync) {
  const schema = (type: "table" | "index" | "trigger") =>
    sql
      .prepare("SELECT name, sql FROM sqlite_schema WHERE type = ? AND sql IS NOT NULL")
      .all(type)
      .map(({ name, sql }) => ({ name: quoted(String(name)), sql: `${String(sql)};` }));
  const tables = schema("table").flatMap((table) => [
    table.sql,
    ...sql
      .prepare(`SELECT * FROM ${table.name}`)
      .all()
      .map(
        (row) =>
          `INSERT INTO ${table.name} (${Object.keys(row).map(quoted).join(",")}) VALUES(${Object.values(row).map(literal).join(",")});`,
      ),
  ]);
  const others = [...schema("index"), ...schema("trigger")].map((item) => item.sql);
  return `${["PRAGMA defer_foreign_keys=TRUE;", ...tables, ...others].join("\n")}\n`;
}
