import type { D1Database } from "@cloudflare/workers-types";
import {
  mediaReferences,
  type Collection,
  type Fields,
  type Value,
  type Values,
} from "@repo/content-contract";

export function visibleValues(fields: Fields, data: Values, localized?: boolean): Values {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([key, field]) => {
      if (localized !== undefined && Boolean(field.localized) !== localized) return [];
      const value = Object.hasOwn(data, key) ? data[key] : undefined;
      return value !== undefined ? [[key, value]] : [];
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
  if (assets.size) {
    const missing = await db
      .prepare(`SELECT ref.key AS field FROM json_each(?) ref WHERE NOT EXISTS (
        SELECT 1 FROM media_assets m WHERE m.id=ref.value AND m.status='ready'
      )`)
      .bind(JSON.stringify(Object.fromEntries(assets)))
      .all<{ field: string }>();
    for (const row of missing.results) errors.set(row.field, "media");
  }
  return Object.fromEntries(errors);
}
