import { wordsKeyOf } from "@repo/definition";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { liveAfterRemoval } from "./drop-copies.ts";
import { collectionOf } from "./layout.ts";
import type { NestedPath } from "./paths.ts";
import { identifier } from "./text.ts";

const isObject = (value: Schema.MutableJson | undefined): value is Schema.MutableJsonObject =>
  Predicate.isObject(value);
const readRows = rowsOf(
  Schema.StructWithRest(Schema.Struct({ row: Schema.Int }), [
    Schema.Record(
      Schema.String,
      Schema.Union([Schema.Int, Schema.Null, Schema.fromJsonString(Schema.MutableJson)]),
    ),
  ]),
);

/** Only descend through document content. A block's values may themselves contain rich text or opaque JSON. */
function visitBlocks(
  node: Schema.MutableJson | undefined,
  type: string | null,
  visit: (values: Schema.MutableJson | undefined) => void,
) {
  if (!isObject(node)) return;
  if (node["type"] === "block") {
    const attrs = node["attrs"];
    if (isObject(attrs) && attrs["block"] === type) visit(attrs["values"]);
  } else if (Array.isArray(node["content"])) {
    for (const part of node["content"]) visitBlocks(part, type, visit);
  }
}

function removeFrom(values: Schema.MutableJson | undefined, [key, ...inside]: NestedPath): boolean {
  if (!isObject(values)) return false;
  let changed = false;
  const [child, ...rest] = inside;
  for (const stored of [key, wordsKeyOf(key)]) {
    if (!Object.hasOwn(values, stored)) continue;
    if (!child) {
      delete values[stored];
      changed = true;
      continue;
    }
    const items = values[stored];
    if (!Array.isArray(items)) continue;
    const visit = (item: Schema.MutableJson | undefined) => {
      if (removeFrom(item, [child.key, ...rest])) changed = true;
    };
    if (key.endsWith(":richText")) visitBlocks(items[0], child.type, visit);
    else {
      for (const item of items) {
        if (child.type === null || (isObject(item) && item["type"] === child.type)) visit(item);
      }
    }
  }
  return changed;
}

type Copy = "values" | "languages" | "draft";

function valuesIn(copy: Copy, data: Schema.MutableJsonObject) {
  if (copy === "values") return [data];
  if (copy === "languages") return Object.values(data);
  const languages = data["languages"];
  return [data["shared"], ...(isObject(languages) ? Object.values(languages) : [])];
}

const pageSize = 50;

/** Read one page at a time in the table's cleanup transaction. Write only copies that lost a value. */
export const dropNested = Effect.fnUntraced(function* (
  table: string,
  paths: readonly NestedPath[],
) {
  if (!paths.length) return [];
  const { sql } = yield* Database;
  const { name, isContent } = collectionOf(table);
  const prune = Effect.fnUntraced(function* (
    source: string,
    copies: Readonly<Record<string, Copy>>,
  ) {
    const where = source === table ? sql`1` : sql`collection = ${name}`;
    const columns = Object.keys(copies).map(identifier).join(", ");
    let after = 0;
    for (;;) {
      const rows =
        yield* readRows(sql`SELECT rowid AS row, ${sql.literal(columns)} FROM ${sql(source)}
        WHERE ${where} AND rowid > ${after} ORDER BY rowid LIMIT ${pageSize}`);
      for (const values of rows) {
        const changes: Record<string, string> = {};
        for (const [column, copy] of Object.entries(copies)) {
          const data = values[column];
          if (!isObject(data)) continue;
          let changed = false;
          for (const item of valuesIn(copy, data)) {
            for (const path of paths) if (removeFrom(item, path)) changed = true;
          }
          if (changed) changes[column] = JSON.stringify(data);
        }
        if (Object.keys(changes).length) {
          const live =
            source === "pakshi_entries" && changes["draft"]
              ? sql.literal(`, live = ${liveAfterRemoval}`)
              : sql``;
          yield* sql`UPDATE ${sql(source)} SET ${sql.update(changes)}${live} WHERE rowid = ${values.row}`;
        }
        after = values.row;
      }
      if (rows.length < pageSize) return;
    }
  });
  yield* prune(table, { more: "values", folded: "values" });
  if (isContent) {
    yield* prune("pakshi_entries", {
      draft: "draft",
      planned: "draft",
      summary: "languages",
      folded: "languages",
    });
    yield* prune("pakshi_versions", { draft: "draft" });
  }
  return [...new Set(paths.map(([key]) => key))];
});
