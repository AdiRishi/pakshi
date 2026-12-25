import { Published } from "@repo/data";
import type { SiteDefinition } from "@repo/definition";
import { Database, Jobs } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { removePassages } from "./passages.ts";
import { openIndex } from "./search-index.ts";
import { howItIsMade, updateJob } from "./update.ts";

/** Forgets the entries of a collection that aren't published any more. */
export const forgetJob = call("search.forget", {
  input: { collection: Schema.String },
  output: Schema.Void,
});

export const forget = Effect.fn("search.forget")(function* (collection: string) {
  const { sql } = (yield* openIndex).passages;
  const published = new Set(yield* (yield* Published).ids(collection));
  const there = yield* sql<{ id: string; entry: string }>`SELECT id, entry FROM passages
    WHERE collection = ${collection}`;
  yield* removePassages(there.flatMap(({ id, entry }) => (published.has(entry) ? [] : [id])));
});

/** What the index depends on, apart from the content. */
const madeFor = ({ search = {}, languages, collections }: SiteDefinition) =>
  JSON.stringify([
    howItIsMade,
    languages,
    Object.entries(search).map(([name, fields]) => [name, fields, collections[name]]),
  ]);

const jobsAtOnce = 100;

/**
 * Makes the index fit another definition. What is there already stays and answers until it is
 * replaced, and a passage that stays the same isn't read by the model again.
 */
export const rebuild = Effect.fn("search.rebuild")(function* (site: SiteDefinition) {
  if (!site.search) return;
  const { sql, batch } = (yield* openIndex).passages;
  const what = madeFor(site);
  const [same] = yield* sql`SELECT 1 FROM made_for WHERE what = ${what}`;
  if (same) return;

  const searched = Object.keys(site.search);
  const dropped = yield* sql<{ id: string }>`SELECT id FROM passages
    WHERE collection NOT IN (SELECT value FROM json_each(${JSON.stringify(searched)}))`;
  yield* removePassages(dropped.map(({ id }) => id));

  const database = yield* Database;
  const jobs = yield* Jobs;
  // The clock sends them. Thousands would be too many for this job to send itself.
  const at = new Date(yield* Clock.currentTimeMillis);
  for (const collection of searched) {
    yield* forget(collection);
    const entries = yield* (yield* Published).ids(collection);
    const updates = yield* Effect.forEach(entries, (entry) =>
      jobs.save(updateJob, { collection, entry }, { key: `${collection}/${entry}`, at }),
    );
    for (const some of Arr.chunksOf(updates, jobsAtOnce)) yield* database.batch(some);
  }
  yield* batch([sql`DELETE FROM made_for`, sql`INSERT INTO made_for VALUES (${what})`]);
});
