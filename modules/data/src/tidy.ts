import { Files } from "@repo/files";
import { Database, forgetOldReleases } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { draftOwner } from "./publishing/draft.ts";
import { versionOwner } from "./publishing/publish.ts";
import { Collections } from "./schema/collections.ts";
import { dropUnused } from "./schema/drop-unused.ts";
import { isContent } from "./schema/layout.ts";
import { identifier } from "./schema/text.ts";
import { canHoldFiles, fileOwner } from "./writing/files.ts";

const keepDeleted = 30 * 86_400_000;
const atOnce = 100;

/** Forgets what was deleted 30 days ago, with its files, and what no release needs any more. */
export const tidy = Effect.fn("data.tidy")(function* () {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  const collections = yield* (yield* Collections).all;
  const before = (yield* Clock.currentTimeMillis) - keepDeleted;

  for (const collection of collections.values()) {
    if (isContent(collection.definition)) continue;
    const table = identifier(collection.table);
    const withFiles = [...collection.fields.values()].filter(({ field }) =>
      canHoldFiles.has(field.kind),
    );
    const old = yield* sql.unsafe<{ id: string }>(
      `SELECT id FROM ${table} WHERE deleted_at < ? ORDER BY deleted_at LIMIT ${atOnce}`,
      [before],
    );
    yield* batch([
      ...old.flatMap(({ id }) =>
        withFiles.flatMap(({ name }) => files.use(fileOwner(collection, id, name), [])),
      ),
      sql.unsafe<object>(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`, [
        JSON.stringify(old.map(({ id }) => id)),
      ]),
    ]);
  }

  const entries = yield* sql<{ collection: string; id: string }>`
    SELECT collection, id FROM pakshi_entries WHERE deleted_at < ${before}
    ORDER BY deleted_at LIMIT ${atOnce}`;
  for (const { collection, id } of entries) {
    const versions = yield* sql<{ id: string }>`SELECT id FROM pakshi_versions
      WHERE collection = ${collection} AND entry = ${id}`;
    yield* batch([
      ...files.use(draftOwner(collection, id), []),
      ...versions.flatMap((version) => files.use(versionOwner(collection, id, version.id), [])),
      sql`DELETE FROM pakshi_versions WHERE collection = ${collection} AND entry = ${id}`,
      sql`DELETE FROM pakshi_addresses WHERE collection = ${collection} AND entry = ${id}`,
      sql`DELETE FROM pakshi_entries WHERE collection = ${collection} AND id = ${id}`,
    ]);
  }

  yield* sql`DELETE FROM pakshi_previews WHERE ends_at < ${yield* Clock.currentTimeMillis}`;
  yield* forgetOldReleases;
  yield* dropUnused().pipe(Effect.catchTag("SchemaError", Effect.die));
});
