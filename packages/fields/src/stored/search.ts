import { foldText, type FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";

import { itemsIn } from "./decode.ts";
import { keyOf } from "./keys.ts";

/*
 * The definition decides the tables and columns, so most statements here are put together as text.
 * What somebody typed is never in that text. It is bound, or in a table that the statement reads.
 */

export const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

export const literal = (value: string | number) =>
  Number.isFinite(value) ? String(value) : `'${String(value).replaceAll("'", "''")}'`;

/** Keys stay as they are. A group or address has its values inside a list. */
function fold(value: Json): Json {
  if (typeof value === "string") return foldText(value);
  if (Array.isArray(value)) return value.map(fold);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, fold(part)]));
  return value;
}

type Field = { readonly key: string; readonly field: FieldDefinition };

export const isSearchText = ({ kind }: FieldDefinition) =>
  kind === "text" || kind === "slug" || kind === "select";

/** The same parts of a group go into the index and into Studio's search condition. */
export function searchableIn(group: FieldDefinition): readonly Field[] {
  if (group.kind !== "group") return [];
  return Object.entries(group.fields).flatMap(([name, field]) => {
    if ("private" in field && field.private) return [];
    if (!isSearchText(field) && field.kind !== "group" && field.kind !== "address") return [];
    return [{ key: keyOf(name, field), field }];
  });
}

function foldedGroup(group: FieldDefinition, value: Json): Json {
  if (value === null) return null;
  const parts = searchableIn(group);
  return itemsIn(group, value).map(({ values }) =>
    Object.fromEntries(
      parts.flatMap(({ key, field }): [string, Json][] => {
        const part = values[key];
        if (part == null) return [];
        return [[key, field.kind === "group" ? foldedGroup(field, part) : fold(part)]];
      }),
    ),
  );
}

/** Only the kinds of stored values that a filter or a list looks through. */
export function foldedValues(values: Readonly<Record<string, Json>>, fields: Iterable<Field> = []) {
  const folded = Object.fromEntries(
    Object.entries(values).flatMap(([key, value]): [string, Json][] =>
      /:(text|date|slug|choices|address)$/u.test(key) ? [[key, fold(value)]] : [],
    ),
  );
  for (const { key, field } of fields) {
    const value = values[key];
    if (field.kind === "group" && value !== undefined) folded[key] = foldedGroup(field, value);
  }
  return folded;
}

// A suffix separates collection names from the names FTS5 gives its own tables.
export const foldedIn = (table: string) => `pakshi_folded_${table}#`;

/** The row holds the only copy. SQLite keeps the trigrams in step with it, even on deletion. */
export function textIndex(table: string) {
  const name = foldedIn(table);
  const index = identifier(name);
  const insert = `INSERT INTO ${index}(rowid, folded) VALUES (new.rowid, new.folded);`;
  const remove = `INSERT INTO ${index}(${index}, rowid, folded) VALUES ('delete', old.rowid, old.folded);`;
  const on = (action: string, when: string, statements: string) =>
    `CREATE TRIGGER ${identifier(name + " " + action)} AFTER ${action} ON ${identifier(table)} ${when}
      BEGIN ${statements} END`;
  return [
    `CREATE VIRTUAL TABLE ${index} USING fts5(folded, content=${literal(table)}, tokenize='trigram case_sensitive 1')`,
    `INSERT INTO ${index}(${index}) VALUES ('rebuild')`,
    on("INSERT", "", insert),
    on("UPDATE OF folded", "WHEN new.folded <> old.folded", remove + insert),
    on("DELETE", "", remove),
  ];
}

/** FTS5 looks through JSON. Quoting the phrase keeps its operators literal. */
export function searchPhrase(word: string) {
  if (!/^.{3}/su.test(word)) return undefined;
  const phrase = JSON.stringify(word).slice(1, -1).replaceAll('"', '""');
  return `"${phrase}"`;
}
