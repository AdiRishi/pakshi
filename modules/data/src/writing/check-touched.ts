import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { checkRows } from "../schema/saved-entries.ts";
import { carryOut, toPart } from "./parts.ts";
import { uniqueRules } from "./rules.ts";

/** A shared edit can change translations outside the publication request. */
export const checkPublished = Effect.fnUntraced(function* (
  writer: Collection,
  ids?: readonly string[],
) {
  const live = yield* Collections.liveForWrite;
  const collection = live ? live.collections.get(writer.name) : writer;
  if (collection?.table !== writer.table) return;
  yield* checkRows(collection, live, ids);
});

/** Restores and kept holds can predate even the release that makes them visible. */
export const checkTouched = Effect.fnUntraced(function* (
  saved: readonly Collection[],
  recheck: readonly Collection[],
) {
  if (!saved.length && !recheck.length) return;
  const live = yield* Collections.liveForWrite;
  for (const writer of new Set(live ? [...saved, ...recheck] : recheck)) {
    const collection = live ? live.collections.get(writer.name) : writer;
    if (collection?.table !== writer.table) continue;
    yield* checkRows(collection, live);
    if (live) {
      const run = yield* toPart;
      yield* carryOut(uniqueRules(collection, "all").map(run));
    }
    if (writer.approved && collection.approved) yield* checkRows(collection.approved, live);
  }
});
