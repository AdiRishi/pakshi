import type { FieldDefinition, Fields } from "@repo/definition";

import { literal } from "./text.ts";

/** Some JSON objects that a query goes through, such as the items of a list. */
export interface Objects {
  /** What follows FROM. */
  readonly source: string;
  /** One of the objects, as SQL. */
  readonly item: string;
  readonly tests: readonly string[];
  /** How many lists and texts they are in. */
  readonly depth: number;
}

/** What is inside a field: a group, the items of a list, or the blocks of one type. */
export interface Contents {
  /** `null` for a group and for a list, whose items are all alike. */
  readonly type: string | null;
  readonly fields: Fields;
  readonly objects: Objects;
}

/** Goes on into a field of those objects. `key` is what the field is kept under. */
export function contentsIn(
  field: FieldDefinition,
  { source, item, tests, depth }: Objects,
  key: string,
): readonly Contents[] {
  const row = `i${depth}`;
  const stored = literal(`$."${key}"`);
  const items = {
    source: `${source}, json_each(${item}, ${stored}) ${row}`,
    item: `${row}.value`,
    depth: depth + 1,
  };
  switch (field.kind) {
    case "list":
    case "group": {
      // SQLite gives one row without a value for a list that is `null`.
      const objects = { ...items, tests: [...tests, `${row}.value IS NOT NULL`] };
      return [{ type: null, fields: field.fields, objects }];
    }
    case "blocks":
      return Object.entries(field.types).map(([type, fields]) => ({
        type,
        fields,
        objects: { ...items, tests: [...tests, `${row}.value ->> '$.type' = ${literal(type)}`] },
      }));
    case "richText": {
      // A block can be anywhere in the document, such as in a quote.
      const attribute = (name: string) => `${item} -> (${row}.path || '.attrs.${name}')`;
      return Object.entries(field.blocks ?? {}).map(([type, fields]) => ({
        type,
        fields,
        objects: {
          source: `${source}, json_tree(${item}, ${stored}) ${row}`,
          item: `(${attribute("values")})`,
          tests: [
            ...tests,
            `${row}.key = 'type' AND ${row}.atom = 'block'`,
            `${attribute("block")} = ${literal(JSON.stringify(type))}`,
          ],
          depth: depth + 1,
        },
      }));
    }
    default:
      return [];
  }
}
