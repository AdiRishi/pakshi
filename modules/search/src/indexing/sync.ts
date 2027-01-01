import { job } from "@repo/module/contract";
import { Call, Database, Jobs, releaseIdentity, rowsOf, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { keyFor, passageId, request, SearchIndex, type SearchBinding } from "./search-index.ts";

const Change = Schema.Struct({
  number: Schema.Int,
  id: Schema.String,
  item: Schema.NullOr(Schema.String),
});
const readChanges = rowsOf(
  Schema.Union([
    Schema.Struct({ ...Change.fields, text: Schema.Null }),
    Schema.Struct({
      ...Change.fields,
      text: Schema.String,
      language: Schema.String,
      entry: Schema.String,
      collection: Schema.String,
    }),
  ]),
);
const batch = 20;

const remove = Effect.fn("search.remove")(function* (
  instance: SearchBinding,
  { id, item }: typeof Change.Type,
) {
  const key = keyFor(id);
  const lookup = () =>
    request(
      "look up a search item",
      async () =>
        (await instance.items.list({ key, source: "builtin" })).result.find(
          (row) => row.key === key,
        )?.id,
    );
  const known = item ?? (yield* lookup());
  if (known)
    yield* request("delete a search item", () => instance.items.delete(known)).pipe(
      Effect.catch(
        Effect.fnUntraced(function* (error) {
          if (yield* lookup()) return yield* error;
        }),
      ),
    );
  return null;
});

const syncBatch = Effect.fnUntraced(function* (instance: SearchBinding) {
  const { sql } = yield* Database;
  const { release } = yield* Call;
  const changes =
    yield* readChanges(sql`SELECT c.number, c.id, i.item, p.collection, p.entry, p.language, p.text
    FROM search_changes c LEFT JOIN search_items i USING (id)
    LEFT JOIN semantic_passages p ON p.id = c.id
    ORDER BY c.number LIMIT ${batch}`);
  yield* Effect.forEach(
    changes,
    Effect.fnUntraced(function* (change) {
      const { id, number } = change;
      // Earlier uploads in this batch may have waited across a release switch.
      if (change.text !== null && (yield* releaseIdentity("live"))?.number !== release.number)
        return;
      const item =
        change.text === null
          ? yield* remove(instance, change)
          : (yield* request("upload a search item", () =>
              instance.items.upload(keyFor(id), change.text, {
                metadata: {
                  collection: change.collection,
                  entry: change.entry,
                  language: change.language,
                },
              }),
            )).id;
      yield* transaction(
        Effect.gen(function* () {
          if (item)
            yield* sql`INSERT OR REPLACE INTO search_items (id, item) VALUES (${id}, ${item})`;
          else yield* sql`DELETE FROM search_items WHERE id = ${id}`;
          yield* sql`DELETE FROM search_changes WHERE number = ${number}`;
          // An older request can finish after the opposite change has already finished.
          yield* sql`INSERT OR IGNORE INTO search_changes (id) SELECT ${id}
        WHERE EXISTS (SELECT 1 FROM semantic_passages WHERE id = ${id}) <> ${item ? 1 : 0}`;
        }),
      );
    }),
    { concurrency: 3, discard: true },
  );
  return changes.length;
});

export const sync = Effect.fn("search.sync")(function* () {
  const index = yield* SearchIndex;
  if (!index) return false;
  // A replacement job owns the retry even if the previous upload is still running.
  if (yield* index.writer.withPermit(syncBatch(index.instance))) index.pages.clear();
  // Check after releasing the permit. A publication during the batch left its changes for us.
  const { sql } = yield* Database;
  return (yield* sql`SELECT 1 FROM search_changes LIMIT 1`).length > 0;
});

export const auditJob = job("search.audit", {
  page: Schema.optionalKey(Schema.Int),
  scan: Schema.optionalKey(Schema.String),
});

const pageSize = 50;

/** Queued items count as present. Ranking can lag behind the item list for minutes. */
export const audit = Effect.fn("search.audit")(function* ({
  page = 1,
  scan = crypto.randomUUID(),
}: {
  readonly page?: number;
  readonly scan?: string;
}) {
  const index = yield* SearchIndex;
  if (!index) return false;
  const { sql } = yield* Database;
  const { result } = yield* request("list search items", () =>
    index.instance.items.list({ page, per_page: pageSize }),
  );
  const items = result.flatMap(({ id: item, key, status, next_action }) => {
    const id = passageId(key);
    return id
      ? [
          {
            id,
            item,
            retry: status === "error" || status === "skipped" || next_action === "DELETE",
          },
        ]
      : [];
  });
  const json = JSON.stringify(items);
  yield* sql`INSERT OR REPLACE INTO search_items (id, item, observed)
    SELECT value ->> 'id', value ->> 'item', ${scan} FROM json_each(${json})`;
  yield* sql`INSERT OR IGNORE INTO search_changes (id)
    SELECT value ->> 'id' FROM json_each(${json}) WHERE value ->> 'retry' OR
    NOT EXISTS (SELECT 1 FROM semantic_passages p WHERE p.id = value ->> 'id')`;
  if (result.length === pageSize) {
    yield* (yield* Jobs).send(auditJob, { page: page + 1, scan });
    return false;
  }
  yield* sql`INSERT OR IGNORE INTO search_changes (id)
    SELECT p.id FROM semantic_passages p LEFT JOIN search_items i USING (id)
    WHERE i.observed IS NOT ${scan}`;
  return true;
});
