import { published } from "@repo/data/contract";
import type { SiteDefinition } from "@repo/definition";
import { call } from "@repo/module/contract";
import {
  ask,
  Call,
  Database,
  hash,
  Jobs,
  rowsOf,
  storedDefinitions,
  transaction,
} from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { learn } from "./learn.ts";
import { howItIsMade, update } from "./update.ts";
import { putOnList, selectNames, Waiting } from "./waiting.ts";

/** Does a part of what is waiting, and leaves the rest to the next one. */
export const workJob = call("search.work", { input: {}, output: Schema.Void });

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));
const readMade = rowsOf(Schema.Struct({ what: Schema.String }));
const readWaiting = rowsOf(Waiting);

/** Names what the index depends on, apart from the content. */
const madeForThis = Effect.fnUntraced(function* ({
  search = {},
  languages,
  collections,
}: SiteDefinition) {
  const { sql } = yield* Database;
  const [index] = yield* readIds(sql`SELECT id FROM this_index`);
  const searched = Object.entries(search).map(([name, fields]) => [
    name,
    fields,
    collections[name],
  ]);
  return yield* hash(JSON.stringify([index?.id, howItIsMade, languages, searched]));
});

/** A value of a statement can have a few MB at most. */
const listedAtOnce = 10_000;

/**
 * Lists every entry that should be in the index or is in it. What is there already stays and
 * answers until it is replaced, and the model doesn't read a passage again that stays the same.
 */
const listEverything = Effect.fnUntraced(function* (searched: readonly string[], madeFor: string) {
  const { sql } = yield* Database;
  for (const collection of searched)
    for (const ids of Arr.chunksOf(yield* ask(published, "ids", { collection }), listedAtOnce))
      yield* putOnList(
        sql,
        sql`SELECT ${collection} AS collection, value AS id FROM json_each(${JSON.stringify(ids)})`,
      );
  yield* putOnList(sql, sql`SELECT DISTINCT collection, entry AS id FROM passages`);
  yield* sql`DELETE FROM pakshi_search_made_for`;
  yield* sql`INSERT INTO pakshi_search_made_for VALUES (${madeFor})`;
});

/** Crosses entries off the list, and says how many of them were still on it. */
const crossOff = Effect.fnUntraced(function* (some: readonly Waiting[], madeFor: string) {
  const { sql } = yield* Database;
  const done = yield* sql`DELETE FROM pakshi_search_waiting WHERE number IN
    (SELECT value FROM json_each(${JSON.stringify(some.map(({ number }) => number))}))
    RETURNING number`;
  // Another release can have gone live and been done with these before this one wrote them.
  const [made] = yield* readMade(sql`SELECT what FROM pakshi_search_made_for`);
  if (made?.what !== madeFor) yield* putOnList(sql, selectNames(sql, some));
  return done.length;
});

/** `false` if another job was faster with some of them, which then goes on. */
const updateSome = Effect.fnUntraced(function* (some: readonly Waiting[], madeFor: string) {
  yield* Effect.forEach(
    Map.groupBy(some, ({ collection }) => collection),
    ([collection, entries]) =>
      update(
        collection,
        entries.map(({ id }) => id),
      ),
    { discard: true },
  );
  return (yield* transaction(crossOff(some, madeFor))) === some.length;
});

/** A long talk is thousands of passages, and all of these are in memory together. */
const entriesAtOnce = 50;

/**
 * First the words of the entries that wait, the newest first, and then what the passages mean. A
 * job goes on with another one only if it was the first to finish its part. So two that started at
 * the same time become one, and what a job leaves behind when it dies is still on the lists.
 */
const doNextPart = Effect.fnUntraced(function* (searched: readonly string[], madeFor: string) {
  const { sql } = yield* Database;
  const [made] = yield* readMade(sql`SELECT what FROM pakshi_search_made_for`);
  if (made?.what !== madeFor) {
    yield* transaction(listEverything(searched, madeFor));
    return true;
  }
  const waiting = yield* readWaiting(sql`SELECT number, collection, entry AS id
    FROM pakshi_search_waiting ORDER BY number DESC LIMIT ${entriesAtOnce}`);
  if (!(yield* updateSome(waiting, madeFor))) return false;
  return waiting.length === entriesAtOnce || (yield* learn());
});

/** Whether an index was made that no release can use again. Then everything in it goes. */
const isLeftBehind = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [made] = yield* sql`SELECT 1 FROM pakshi_search_made_for`;
  if (!made) return false;
  return !(yield* storedDefinitions).some(({ search }) => search);
});

export const work = Effect.fn("search.work")(function* () {
  const { definition } = (yield* Call).release;
  if (!definition.search && !(yield* isLeftBehind)) return;
  const searched = Object.keys(definition.search ?? {});
  const hasMore = yield* doNextPart(searched, yield* madeForThis(definition));
  if (hasMore) yield* (yield* Jobs).send(workJob, {});
});
