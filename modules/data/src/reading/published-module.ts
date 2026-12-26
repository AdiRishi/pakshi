import { keyOf } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Database, defineModule, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { published } from "../contract/published.ts";
import { findCollection } from "../schema/collections.ts";

const readItems = rowsOf(Schema.Struct({ entry: Schema.String, item: Schema.String }));

const items = Effect.fnUntraced(function* ({
  collection: name,
  list,
  ids,
}: InputOf<typeof published, "items">) {
  const { sql } = yield* Database;
  const { table, definition } = yield* findCollection(name);
  const field = definition.fields[list];
  if (!field) return yield* Effect.die(new Error(`${name} has no ${list}.`));
  return yield* readItems(sql`SELECT DISTINCT e.id AS entry, item.value ->> 'id' AS item
    FROM ${sql(table)} e, json_each(e.more, ${`$."${keyOf(list, field)}"`}) item
    WHERE ${isOneOf(sql, "e.id", ids)}`);
});

/** It has no tables of its own, so it is a part of the module `data`. */
export const publishedModule = defineModule(published, { migrations: [], handlers: { items } });
