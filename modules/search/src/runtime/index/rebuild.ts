import { Published } from "@repo/data";
import type { SiteDefinition } from "@repo/definition";
import { Call, Jobs } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { digest } from "./digest.ts";
import { removePassages } from "./passages.ts";
import { openIndex } from "./search-index.ts";
import { howItIsMade, update } from "./update.ts";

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

/** The same as when a release goes live. It costs one query if there is nothing to do. */
export const rebuildJob = call("search.rebuild", { input: {}, output: Schema.Void });

/** Brings some entries of one collection up to date, and leaves the rest to the next job. */
export const fillJob = call("search.fill", {
  input: {
    madeFor: Schema.String,
    collection: Schema.String,
    /** The last entry that is done. */
    after: Schema.NullOr(Schema.String),
  },
  output: Schema.Void,
});

/** Names what the index depends on, apart from the content. */
const madeForThis = ({ search = {}, languages, collections }: SiteDefinition) =>
  digest(
    JSON.stringify([
      howItIsMade,
      languages,
      Object.entries(search).map(([name, fields]) => [name, fields, collections[name]]),
    ]),
  );

/**
 * Makes the index fit another definition. What is there already stays and answers until it is
 * replaced, and a passage that stays the same isn't read by the model again.
 */
export const rebuild = Effect.fn("search.rebuild")(function* (site: SiteDefinition) {
  const searched = Object.keys(site.search ?? {});
  const [collection] = searched;
  if (collection === undefined) return;
  const { sql } = (yield* openIndex).passages;
  const madeFor = yield* madeForThis(site);
  const [same] = yield* sql`SELECT 1 FROM made_for WHERE what = ${madeFor}`;
  if (same) return;

  const dropped = yield* sql<{ id: string }>`SELECT id FROM passages
    WHERE collection NOT IN (SELECT value FROM json_each(${JSON.stringify(searched)}))`;
  yield* removePassages(dropped.map(({ id }) => id));
  yield* (yield* Jobs).send(fillJob, { madeFor, collection, after: null });
});

const entriesAtOnce = 50;

/** One job after the other, because Vectorize refuses more than a few writes at a time. */
export const fill = Effect.fn("search.fill")(function* ({
  madeFor,
  collection,
  after,
}: typeof fillJob.payloadSchema.Type) {
  const site = (yield* Call).release.definition;
  // The queue runs the Runtime before this one for some seconds after a deployment.
  if (madeFor !== (yield* madeForThis(site))) return yield* rebuild(site);

  const { send } = yield* Jobs;
  const published = yield* (yield* Published).ids(collection);
  const left = after === null ? published : published.filter((id) => id > after);
  const entries = left.slice(0, entriesAtOnce);
  if (after === null) yield* forget(collection);
  yield* update({ collection, entries });
  const last = entries.at(-1);
  if (last !== undefined && left.length > entries.length)
    return yield* send(fillJob, { madeFor, collection, after: last });

  const searched = Object.keys(site.search ?? {});
  const next = searched[searched.indexOf(collection) + 1];
  if (next !== undefined) return yield* send(fillJob, { madeFor, collection: next, after: null });
  const { sql, batch } = (yield* openIndex).passages;
  yield* batch([sql`DELETE FROM made_for`, sql`INSERT INTO made_for VALUES (${madeFor})`]);
});
