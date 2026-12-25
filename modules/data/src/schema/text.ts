/*
 * The definition decides the tables and columns, so most statements here are put together as text.
 * What somebody typed is never in that text. It is bound, or in a table that the statement reads.
 */

export const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

export const literal = (value: string | number) =>
  Number.isFinite(value) ? String(value) : `'${String(value).replaceAll("'", "''")}'`;

export const allOf = (conditions: readonly string[]) =>
  conditions.length ? conditions.map((condition) => `(${condition})`).join(" AND ") : "1";
