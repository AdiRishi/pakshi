import type { FieldDefinition, Fields } from "@repo/definition";
import { keyOf } from "@repo/fields";
import * as Schema from "effect/Schema";

import type { Collection, StoredField } from "./layout.ts";

const Child = Schema.Struct({ type: Schema.NullOr(Schema.String), key: Schema.String });
const NestedPath = Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Child]);
export type NestedPath = typeof NestedPath.Type;
export const readPath = Schema.decodeUnknownSync(Schema.fromJsonString(NestedPath));
export const isNestedKey = (key: string) => key.startsWith("[");
export const topLevel = "key NOT LIKE '[%'";

export function childrenOf(field: FieldDefinition): readonly [string | null, Fields][] {
  switch (field.kind) {
    case "list":
    case "group":
      return [[null, field.fields]];
    case "blocks":
      return Object.entries(field.types);
    case "richText":
      return Object.entries(field.blocks ?? {});
    default:
      return [];
  }
}

/** Top-level keys start with a field name. A JSON array identifies a path inside one. */
export function storageKeys({ table, fields }: Collection) {
  const keys: [table: string, key: string, place: StoredField["place"]][] = [];
  function inside(field: FieldDefinition, path: NestedPath) {
    for (const [type, children] of childrenOf(field)) {
      for (const [name, child] of Object.entries(children)) {
        const next: NestedPath = [...path, { type, key: keyOf(name, child) }];
        keys.push([table, JSON.stringify(next), "more"]);
        inside(child, next);
      }
    }
  }
  for (const { key, field, place } of fields.values()) {
    keys.push([table, key, place]);
    inside(field, [key]);
  }
  return keys;
}
