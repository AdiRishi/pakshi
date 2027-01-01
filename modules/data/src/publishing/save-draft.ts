import { hour, minute } from "@repo/definition/time";
import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Collection } from "../schema/layout.ts";
import { saveAll } from "../writing/parts.ts";
import {
  emptyDraft,
  findContent,
  findRevision,
  storeDrafts,
  unchanged,
  writeDraft,
  writeInto,
  type Entry,
  type EntryName,
  type Writing,
} from "./draft.ts";
import { refuseKeptFiles } from "./files.ts";
import { keepForRestore, keepReplaced } from "./versions.ts";

interface ToSave extends EntryName, Writing {
  /** The one that this changes, or `null` for a new entry. */
  readonly revision: string | null;
  readonly isRestore?: boolean;
}

/** Whoever writes on after this long can't undo what they wrote before. */
const oneSitting = hour;
/** Two colleagues who write at once would else keep a draft for each change. */
const oneTurn = 5 * minute;

/**
 * Keeps the draft that somebody goes on with, if somebody else wrote it, or if they did so earlier.
 * Without it, a text that they spoil is gone.
 */
const keepBefore = Effect.fnUntraced(function* (
  collection: Collection,
  entry: Entry,
  isRestore: boolean,
) {
  if (isRestore) return (yield* keepForRestore(collection, entry)).statements;
  const { id, draft, updated_at: at, updated_by_id: byId } = entry;
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const now = yield* Clock.currentTimeMillis;
  const isTheirs = byId === (staff?.id ?? null);
  // Code writes over its own text as often as it likes. Kept, those would push out what staff wrote.
  if (isTheirs && (staff === null || at > now - oneSitting)) return [];
  // What a colleague wrote is always kept before the site's code writes over it, and the other way round.
  const areColleagues = !isTheirs && staff !== null && byId !== null;
  const since = areColleagues ? now - oneTurn : now;
  const [kept] = yield* sql`SELECT 1 FROM pakshi_versions
    WHERE collection = ${collection.name} AND entry = ${id}
      AND (replaced_at > ${since} OR draft = ${writeDraft(draft)})`;
  return kept ? [] : yield* keepReplaced(collection, entry);
});

/** Keeps what staff have written. It may be unfinished, and nobody else sees it. */
export const saveDraft = Effect.fn("data.saveDraft")(function* (input: ToSave) {
  const collection = yield* findContent(input.collection);
  const { name, definition } = collection;
  if (definition.made === "single" && input.id !== name)
    return yield* new Refusal({
      code: "invalid",
      message: `${name} is a single, so the ID of its only entry is "${name}".`,
      collection: name,
    });
  const { id, revision } = input;
  const entry = revision === null ? undefined : yield* findRevision({ ...input, revision });
  const before = entry?.draft ?? emptyDraft;
  const draft = yield* writeInto(collection, before, input, entry);
  if (revision !== null && writeDraft(draft) === writeDraft(before)) {
    // Another editor can save while we compare uploaded files.
    const isUnchanged = yield* unchanged;
    yield* saveAll([isUnchanged(input, revision)]);
    return { revision };
  }
  yield* refuseKeptFiles(collection, id, before, draft);
  const kept = entry ? yield* keepBefore(collection, entry, input.isRestore ?? false) : [];
  return yield* storeDrafts(collection, [{ id, draft, before: entry }], kept);
});
