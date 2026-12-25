import { inside, namedFiles, problemAt, refuseProblems, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";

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
  const { sql, batch } = yield* Database;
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
  const found = yield* batch(
    owned.map(({ name, table }) => {
      const uses = (records.get(name) ?? []).map(({ file, owner }) => [
        file,
        owner.id.split("/")[0],
      ]);
      return sql.unsafe<{ file: string }>(
        `SELECT u.value ->> 0 AS file FROM json_each(?) u JOIN ${identifier(table)} e
          ON e.id = u.value ->> 1 WHERE e.account_id = ? AND e.deleted_at IS NULL`,
        [JSON.stringify(uses), accountId],
      );
    }),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  for (const { file } of found.flat()) own.add(file);

  const problems = [...collection.fields.values()].flatMap(({ name, field, key }) =>
    namedFiles({ [key]: values[key] ?? null }).some((id) => named.includes(id) && !own.has(id))
      ? [
          problemAt(inside([], name, field), {
            is: "other",
            what: "needs a file that is still there. Upload it again.",
          }),
        ]
      : [],
  );
  yield* refuseProblems(collection.name, problems);
});
