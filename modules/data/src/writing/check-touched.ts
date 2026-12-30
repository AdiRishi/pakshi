import type { SiteDefinition } from "@repo/definition";
import { scopeBindings, scopeChanges, storageKind } from "@repo/fields";
import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import { foldEmailsIn } from "../schema/emails.ts";
import type { Collection } from "../schema/layout.ts";
import { checkRows } from "../schema/saved-entries.ts";
import { forStaff } from "../texts/staff/index.ts";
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

const readChanges = rowsOf(
  Schema.Struct({
    collection: Schema.String,
    fields: Schema.fromJsonString(Schema.NullOr(Schema.Array(Schema.String))),
  }),
);

const stale = () => staffRefusal("not_allowed", forStaff.said("access.changed"));

/** Check what actually changed, including the chosen upsert path and any cascades. */
const checkScope = Effect.fnUntraced(function* (live: SiteDefinition, forMember: boolean) {
  const writer = (yield* Call).release.definition;
  if (forMember) {
    if (scopeBindings(writer).size || scopeBindings(live).size) return yield* stale();
    return;
  }
  const changed = scopeChanges(writer, live).flatMap((change) =>
    change.kind === "removed" ? [] : [change.after],
  );
  if (!changed.length) return;
  const directories = new Set(changed.map(({ directory }) => directory));
  const keys = new Map(changed.map(({ collection, key }) => [collection, key]));
  const { sql } = yield* Database;
  const touched = yield* readChanges(sql`SELECT collection,
      CASE WHEN change = 'deleted' THEN 'null' ELSE fields END AS fields FROM pakshi_touched
    UNION SELECT collection, 'null' FROM pakshi_erased`);
  for (const { collection, fields } of touched) {
    const previous = writer.collections[collection];
    if (previous && storageKind(previous) !== "records") continue;
    const key = keys.get(collection);
    if (directories.has(collection) || (key && (!fields || fields.includes(key))))
      return yield* stale();
  }
});

const removed = rowsOf(Schema.Struct({ collection: Schema.String }));

interface Touched {
  readonly saved?: readonly Collection[];
  readonly beforeChecks?: readonly Part[];
  readonly recheck: readonly Collection[];
  readonly forMember: boolean;
  readonly deleting: boolean;
  readonly stoppable: readonly string[];
  readonly goes: "record" | "account";
}

/** Restores and kept holds can predate even the release that makes them visible. */
export const checkTouched = Effect.fnUntraced(function* ({
  saved = [],
  beforeChecks = [],
  recheck,
  stoppable,
  forMember,
  deleting,
  goes,
}: Touched) {
  const touched = saved.length || recheck.length || deleting || forMember;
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
  if (live) yield* checkScope(live.definition, forMember);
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
