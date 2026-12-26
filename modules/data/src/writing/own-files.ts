import { inside, namedFiles, problemAt, refuseProblems, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";

const readFiles = rowsOf(Schema.Struct({ file: Schema.String }));

/**
 * Refuses a file that only somebody else has. The ID of a private file is in its address, so a
 * visitor can know one that they may not open, and a record of their own would open it for them.
 * `uploads` came with this change and are nobody's yet.
 */
export const refuseForeignFiles = Effect.fnUntraced(function* (
  collection: Collection,
  accountId: string,
  values: Stored,
  uploads: ReadonlySet<string>,
) {
  const named = namedFiles(values).filter((id) => !uploads.has(id));
  if (!named.length) return;
  const { sql } = yield* Database;
  const users = yield* (yield* Files).usersOf(named);
  const own = new Set(
    users.flatMap(({ file, owner }) =>
      owner.collection === "accounts" && owner.id === accountId ? [file] : [],
    ),
  );
  const records = Map.groupBy(users, ({ owner }) => owner.collection);
  const owned = [...(yield* (yield* Collections).all).values()].filter(
    ({ name, definition }) => definition.owned && records.has(name),
  );
  for (const { name, table } of owned) {
    const uses = (records.get(name) ?? []).map(({ file, owner }) => [file, owner.id.split("/")[0]]);
    const theirs = yield* readFiles(sql`SELECT u.value ->> 0 AS file
      FROM json_each(${JSON.stringify(uses)}) u JOIN ${sql(table)} e ON e.id = u.value ->> 1
      WHERE e.account_id = ${accountId} AND e.deleted_at IS NULL`);
    for (const { file } of theirs) own.add(file);
  }

  const problems = [...collection.fields.values()].flatMap(({ name, field, key }) =>
    namedFiles({ [key]: values[key] ?? null }).some((id) => named.includes(id) && !own.has(id))
      ? [problemAt(inside([], name, field), { is: "file gone" })]
      : [],
  );
  yield* refuseProblems(collection.name, problems);
});
