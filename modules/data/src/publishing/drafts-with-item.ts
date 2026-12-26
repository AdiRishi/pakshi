import { keyOf } from "@repo/fields";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fieldsOf } from "../schema/layout.ts";
import { findContent } from "./draft.ts";

const readFound = rowsOf(Schema.Struct({ id: Schema.String, text: Schema.String }));

/**
 * The drafts that have one of these texts in an item of a list, such as the SKU of a variant. Capitals
 * don't count. The list and the text are the same in every language.
 */
export const draftsWithItem = Effect.fnUntraced(function* ({
  collection: name,
  list: listName,
  field: fieldName,
  texts,
}: {
  readonly collection: string;
  readonly list: string;
  readonly field: string;
  readonly texts: readonly string[];
}) {
  const { sql } = yield* Database;
  const list = fieldsOf((yield* findContent(name)).definition)[listName];
  const field = list?.kind === "list" ? list.fields[fieldName] : undefined;
  if (!list || !field || !texts.length) return [];
  const text = sql`lower(i.value ->> ${`$."${keyOf(fieldName, field)}"`})`;
  return yield* readFound(sql`SELECT DISTINCT e.id, ${text} AS text
    FROM pakshi_entries e, json_each(e.draft, ${`$.shared."${keyOf(listName, list)}"`}) i
    WHERE e.collection = ${name} AND e.deleted_at IS NULL
      AND ${isOneOf(
        sql,
        "text",
        texts.map((one) => one.toLowerCase()),
      )}`);
});
