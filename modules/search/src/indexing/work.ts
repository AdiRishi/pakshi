import { Published } from "@repo/data";
import type { SiteDefinition } from "@repo/definition";
import { call } from "@repo/module/contract";
import { Call, Database, hash, Jobs, storedDefinitions } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { learn } from "./learn.ts";
import { openIndex, SearchIndex } from "./search-index.ts";
import { howItIsMade, update } from "./update.ts";
import { putOnList, selectNames, type Waiting } from "./waiting.ts";

/** Does a part of what is waiting, and leaves the rest to the next one. */
export const workJob = call("search.work", { input: {}, output: Schema.Void });

/** Names what the index depends on, apart from the content. */
const madeForThis = Effect.fnUntraced(function* ({
  search = {},
  languages,
  collections,
}: SiteDefinition) {
  const { sql } = (yield* openIndex).passages;
  const [index] = yield* sql<{ id: string }>`SELECT id FROM this_index`;
  const searched = Object.entries(search).map(([name, fields]) => [
    name,
    fields,
    collections[name],
  ]);
  return yield* hash(JSON.stringify([index?.id, howItIsMade, languages, searched]));
});

/**
 * Lists every entry that should be in the index or is in it. What is there already stays and
 * answers until it is replaced, and the model doesn't read a passage again that stays the same.
 */
const listEverything = Effect.fnUntraced(function* (searched: readonly string[], madeFor: string) {
  const { sql, batch } = yield* Database;
  const { names } = yield* Published;
  const published = yield* Effect.forEach(searched, names);
  const known = yield* (yield* openIndex).passages.sql<{ collection: string; id: string }>`
    SELECT DISTINCT collection, entry AS id FROM passages`;
  yield* batch([
    ...published.map((entries) => putOnList(sql, entries)),
    ...Arr.chunksOf(known, 10_000).map((some) => putOnList(sql, selectNames(sql, some))),
    sql`DELETE FROM pakshi_search_made_for`,
    sql`INSERT INTO pakshi_search_made_for VALUES (${madeFor})`,
  ]);
});

/** `false` if another job was faster with some of them, which then goes on. */
const updateSome = Effect.fnUntraced(function* (some: readonly Waiting[], madeFor: string) {
  const { sql, batch } = yield* Database;
  yield* Effect.forEach(
    Map.groupBy(some, ({ collection }) => collection),
    ([collection, entries]) =>
      update(
        collection,
        entries.map(({ id }) => id),
      ),
    { discard: true },
  );
  const [done] = yield* batch([
    sql`DELETE FROM pakshi_search_waiting WHERE number IN
      (SELECT value FROM json_each(${JSON.stringify(some.map(({ number }) => number))}))
      RETURNING number`,
    // Another release can have gone live and been done with these before this one wrote them.
    putOnList(
      sql,
      sql`${selectNames(sql, some)}
        WHERE NOT EXISTS (SELECT 1 FROM pakshi_search_made_for WHERE what = ${madeFor})`,
    ),
  ]);
  return done.length === some.length;
});

/** A long talk is thousands of passages, and all of these are in memory together. */
const entriesAtOnce = 50;

/**
 * First the words of the entries that wait, the newest first, and then what the passages mean. A
 * job goes on with another one only if it was the first to finish its part. So two that started at
 * the same time become one, and what a job leaves behind when it dies is still on the lists.
 */
const doNextPart = Effect.fnUntraced(function* (searched: readonly string[], madeFor: string) {
  const { sql, batch } = yield* Database;
  const [[made], waiting] = yield* batch([
    sql<{ what: string }>`SELECT what FROM pakshi_search_made_for`,
    sql<Waiting>`SELECT number, collection, entry AS id FROM pakshi_search_waiting
      ORDER BY number DESC LIMIT ${entriesAtOnce}`,
  ]);
  if (made?.what !== madeFor) {
    yield* listEverything(searched, madeFor);
    return true;
  }
  if (!(yield* updateSome(waiting, madeFor))) return false;
  return waiting.length === entriesAtOnce || (yield* learn());
});

/** Whether an index was made that no release can use again. Then everything in it goes. */
const isLeftBehind = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [made] = yield* sql`SELECT 1 FROM pakshi_search_made_for`;
  if (!made || (yield* SearchIndex) === null) return false;
  return !(yield* storedDefinitions).some(({ search }) => search);
});

export const work = Effect.fn("search.work")(function* () {
  const { definition } = (yield* Call).release;
  if (!definition.search && !(yield* isLeftBehind)) return;
  const searched = Object.keys(definition.search ?? {});
  const hasMore = yield* doNextPart(searched, yield* madeForThis(definition));
  if (hasMore) yield* (yield* Jobs).send(workJob, {});
});
