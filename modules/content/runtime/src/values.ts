import type { D1Database } from "@cloudflare/workers-types";
import { missingMediaFields } from "@pakshi/media-runtime/references";
import {
  mediaReferences,
  type Collection,
  type Fields,
  type Value,
  type Values,
} from "@repo/content-contract";
import { storageKey } from "@repo/fields";

export function requireField(fields: Fields, name: string) {
  const field = fields[name];
  if (!field || !Object.hasOwn(fields, name)) throw new Error("Unknown content field");
  return field;
}

export function storedValues(fields: Fields, data: Values): Values {
  return Object.fromEntries(
    Object.entries(data).map(([name, value]) => [
      storageKey(name, requireField(fields, name)),
      value,
    ]),
  );
}

export function visibleValues(fields: Fields, data: Values, localized?: boolean): Values {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      if (localized !== undefined && Boolean(field.localized) !== localized) return [];
      const key = storageKey(name, field);
      const value = Object.hasOwn(data, key) ? data[key] : undefined;
      return value !== undefined ? [[name, value]] : [];
    }),
  );
}

export function retainHidden(fields: Fields, previous: Values, data: Values): Values {
  const hidden = Object.entries(previous).filter(([key]) => !Object.hasOwn(fields, key));
  return { ...Object.fromEntries(hidden), ...data };
}

export function references(collection: Collection, data: Values) {
  return Object.entries(collection.fields).flatMap(([key, field]) => {
    const value = Object.hasOwn(data, key) ? data[key] : undefined;
    if (field.type !== "reference" || value == null) return [];
    const ids: readonly Value[] = Array.isArray(value) ? value : [value];
    return ids.map((id, position) => ({
      field: key,
      collection: field.collection,
      target: id,
      position,
      many: field.many,
    }));
  });
}

export async function missingReferences(db: D1Database, collection: Collection, data: Values) {
  const refs = references(collection, data);
  const errors = new Map<string, string>();
  if (refs.length) {
    const rows = await db
      .prepare(`SELECT DISTINCT json_extract(r.value,'$.field') AS field
      FROM json_each(?) r LEFT JOIN content_entries e
      ON e.id=json_extract(r.value,'$.target') AND e.collection=json_extract(r.value,'$.collection')
      WHERE e.id IS NULL`)
      .bind(JSON.stringify(refs))
      .all<{ field: string }>();
    for (const row of rows.results) errors.set(row.field, "reference");
  }
  const assets = mediaReferences(collection.fields, data);
  for (const field of await missingMediaFields(db, assets)) errors.set(field, "media");
  return Object.fromEntries(errors);
}
