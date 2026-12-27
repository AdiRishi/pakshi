import { accounts } from "@repo/accounts/contract";
import { Database, Refusal, rowsOf, tell } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { published } from "../contract/published.ts";
import { type RecordName, records } from "../contract/records.ts";
import { isPaidFor, wasPaidFor } from "../refusals.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { isContent } from "../schema/layout.ts";

/** Another module looks them up in one value of a statement, which can have a few MB at most. */
const toldAtOnce = 10_000;

const keyOf = ({ collection, id }: RecordName) => `${collection} ${id}`;
const readNames = rowsOf(Schema.Struct({ collection: Schema.String, id: Schema.String }));

/** What this change has deleted so far, with all that goes along: records, and entries of the staff. */
const findRemoved = Effect.fnUntraced(function* (collections: SiteCollections) {
  const { sql } = yield* Database;
  const found = yield* readNames(sql`SELECT DISTINCT collection, id FROM pakshi_touched
    WHERE change = 'deleted'`);
  const ofStaff = new Set(
    [...collections.values()].flatMap(({ name, definition }) =>
      isContent(definition) ? [name] : [],
    ),
  );
  return {
    names: found.filter(({ collection }) => !ofStaff.has(collection)),
    entries: found.filter(({ collection }) => ofStaff.has(collection)),
  };
});

/** The records whose deletion other modules hear of at this moment. */
const Going = Context.Reference<ReadonlySet<string>>("@repo/data/Going", {
  defaultValue: () => new Set(),
});

/** A module that brings back what it was told of would hear of it again, without end. */
export const refuseGoing = Effect.fnUntraced(function* (names: readonly RecordName[]) {
  const going = yield* Going;
  const found = names.find((name) => going.has(keyOf(name)));
  if (found)
    return yield* new Refusal({
      code: "invalid",
      message: `The record ${found.id} of ${found.collection} is being deleted, so no module can hold or keep it at records.removed.`,
      fix: "Refuse the deletion instead, or make another record.",
      collection: found.collection,
    });
});

/**
 * The end of every change. Other modules hear last what went: every rule was checked by then, and what
 * they change themselves finds the tables of this change empty.
 */
export const finish = Effect.fnUntraced(function* (
  collections: SiteCollections,
  cleared: ReadonlySet<string>,
) {
  const { sql } = yield* Database;
  const { names, entries } = yield* findRemoved(collections);
  yield* sql`DELETE FROM pakshi_touched`;
  const going = new Set([...(yield* Going), ...names.map(keyOf)]);
  if (cleared.size)
    for (const subject of [...names, ...entries])
      if (cleared.has(subject.collection)) yield* tell(accounts, "referencesChanged", { subject });
  for (const some of Arr.chunksOf(names, toldAtOnce))
    yield* Effect.provideService(tell(records, "removed", { records: some }), Going, going);
  for (const some of Arr.chunksOf(entries, toldAtOnce))
    yield* tell(published, "changed", { entries: some });
});

/**
 * Until when others need these records, in milliseconds since 1970: `Infinity` while that has no end,
 * and 0 if nobody ever needed it.
 */
export const neededUntil = Effect.fnUntraced(function* (names: readonly RecordName[]) {
  const latest = new Map<string, number>();
  for (const some of Arr.chunksOf(names, toldAtOnce))
    for (const one of (yield* tell(records, "needed", { records: some })).flat())
      latest.set(keyOf(one), Math.max(latest.get(keyOf(one)) ?? 0, one.until ?? Infinity));
  return (name: RecordName) => latest.get(keyOf(name)) ?? 0;
});

/**
 * What `retain` may not take, also among what would go with it. It comes before other modules hear of
 * the deletion, because that ends what they need.
 */
export const refuseNeeded = Effect.fnUntraced(function* (
  collections: SiteCollections,
  since: number,
) {
  const { names } = yield* findRemoved(collections);
  const untilOf = yield* neededUntil(names);
  const latest = names.reduce((most, name) => Math.max(most, untilOf(name)), 0);
  if (latest === Infinity) return yield* isPaidFor;
  if (latest >= since) return yield* wasPaidFor;
});
