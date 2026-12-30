import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import { foldEmailsIn } from "../schema/emails.ts";
import type { Collection } from "../schema/layout.ts";
import { checkRows } from "../schema/saved-entries.ts";
import { carryOut, type Part, toPart } from "./parts.ts";
import { liveDeletionRules, referenceRules, uniqueRules } from "./rules.ts";

/** A shared edit can change translations outside the publication request. */
export const checkPublished = Effect.fnUntraced(function* (
  writer: Collection,
  ids?: readonly string[],
) {
  const live = yield* Collections.liveForWrite;
  if (!live && ids) return;
  const collection = live ? live.collections.get(writer.name) : writer;
  if (collection?.table !== writer.table) return;
  yield* checkRows(collection, live, ids);
  if (live && !ids) {
    const run = yield* toPart;
    yield* carryOut(referenceRules(live.collections, collection).map(run));
  }
});

const removed = rowsOf(Schema.Struct({ collection: Schema.String }));

interface Touched {
  readonly saved?: readonly Collection[];
  readonly beforeChecks?: readonly Part[];
  readonly recheck: readonly Collection[];
  readonly stoppable: readonly string[];
  readonly goes: "record" | "account";
}

/** Restores and kept holds can predate even the release that makes them visible. */
export const checkTouched = Effect.fnUntraced(function* ({
  saved = [],
  beforeChecks = [],
  recheck,
  stoppable,
  goes,
}: Touched) {
  const touched = saved.length || recheck.length || stoppable.length;
  const live = touched ? yield* Collections.liveForWrite : undefined;
  // Moderation compares the stored words and copies fields that need no review.
  if (live)
    for (const writer of saved) {
      const collection = live.collections.get(writer.name);
      if (collection?.table === writer.table) yield* foldEmailsIn(collection, writer, "saved");
    }
  if (beforeChecks.length) yield* carryOut(beforeChecks);
  const run = yield* toPart;
  for (const writer of new Set(live ? [...saved, ...recheck] : recheck)) {
    const collection = live ? live.collections.get(writer.name) : writer;
    if (collection?.table !== writer.table) continue;
    yield* checkRows(collection, live);
    if (writer.approved && collection.approved) yield* checkRows(collection.approved, live);
    if (live)
      yield* carryOut(
        [...uniqueRules(collection), ...referenceRules(live.collections, collection)].map(run),
      );
  }
  if (!live || !stoppable.length) return;
  const writer = yield* Collections.all;
  const { sql } = yield* Database;
  const gone = yield* removed(
    sql`SELECT DISTINCT collection FROM pakshi_touched WHERE change = 'deleted'`,
  );
  const deleted = new Set<string>();
  for (const { collection: name } of gone) {
    const target = live.collections.get(name);
    if (target && target.table === writer.get(name)?.table && stoppable.includes(name))
      deleted.add(name);
  }
  if (deleted.size)
    yield* carryOut(liveDeletionRules(writer, live.collections, deleted, goes).map(run));
});
