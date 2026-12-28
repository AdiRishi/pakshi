import { published } from "@repo/data/contract";
import { job } from "@repo/module/contract";
import {
  ask,
  Call,
  Database,
  hash,
  isOneOf,
  Jobs,
  Refusal,
  rowsOf,
  storedDefinitions,
  transaction,
} from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { SearchIndex } from "./search-index.ts";
import { auditJob, sync } from "./sync.ts";
import { howItIsMade, update } from "./update.ts";
import { putOnList, Waiting } from "./waiting.ts";

export const workJob = job("search.work", {});
const readMade = rowsOf(Schema.Struct({ what: Schema.String }));
const readWaiting = rowsOf(Waiting);
const entriesAtOnce = 20;

const updateLocal = Effect.fnUntraced(function* () {
  const { definition } = (yield* Call).release;
  const { search, languages, collections } = definition;
  const { sql } = yield* Database;
  const [made] = yield* readMade(sql`SELECT what FROM pakshi_search_made_for`);
  if (!search && (!made || (yield* storedDefinitions).some((site) => site.search))) return false;
  const searched = Object.entries(search ?? {}).map(([name, fields]) => [
    name,
    fields,
    collections[name],
  ]);
  const fingerprint = yield* hash(howItIsMade, JSON.stringify([languages, searched]));
  if (made?.what !== fingerprint) {
    for (const collection of Object.keys(search ?? {}))
      for (const ids of Arr.chunksOf(yield* ask(published, "ids", { collection }), 10_000))
        yield* putOnList(
          sql,
          sql`SELECT ${collection}, value FROM json_each(${JSON.stringify(ids)})`,
        );
    yield* putOnList(sql, sql`SELECT DISTINCT collection, entry FROM passages`);
    yield* sql`INSERT OR REPLACE INTO pakshi_search_made_for VALUES (1, ${fingerprint})`;
  }
  const waiting = yield* readWaiting(sql`SELECT number, collection, entry AS id
    FROM pakshi_search_waiting ORDER BY number LIMIT ${entriesAtOnce}`);
  for (const [collection, entries] of Map.groupBy(waiting, (one) => one.collection))
    yield* update(
      collection,
      entries.map((one) => one.id),
    );
  if (waiting.length)
    yield* sql`DELETE FROM pakshi_search_waiting WHERE ${isOneOf(
      sql,
      "number",
      waiting.map((one) => one.number),
    )}`;
  if (waiting.length === entriesAtOnce) return true;
  if (!search) yield* sql`DELETE FROM pakshi_search_made_for`;
  return false;
});

export const work = Effect.fn("search.work")(function* () {
  if ((yield* transaction(updateLocal())) || (yield* sync()))
    yield* yield* (yield* Jobs).save(workJob, {}, { key: "continue" });
});

export const rebuild = Effect.fn("search.rebuild")(function* () {
  const { sql } = yield* Database;
  if (!(yield* Call).release.definition.search)
    return yield* new Refusal({ code: "invalid", message: "This site has no search." });
  yield* transaction(
    Effect.gen(function* () {
      yield* sql`DELETE FROM pakshi_search_made_for`;
      if (yield* SearchIndex)
        yield* sql`INSERT OR REPLACE INTO search_changes (id) SELECT id FROM passages WHERE private = 0`;
      yield* yield* (yield* Jobs).save(workJob, {}, { key: "rebuild" });
    }),
  );
});

export const checkIndex = Effect.fn("search.check")(function* () {
  const { sql } = yield* Database;
  const { search } = (yield* Call).release.definition;
  if (
    !search &&
    !(yield* sql`SELECT 1 FROM pakshi_search_made_for UNION ALL SELECT 1 FROM search_changes LIMIT 1`)
      .length
  )
    return;
  const jobs = yield* Jobs;
  yield* jobs.send(workJob, {});
  if (search && (yield* SearchIndex)) yield* jobs.send(auditJob, {});
});
