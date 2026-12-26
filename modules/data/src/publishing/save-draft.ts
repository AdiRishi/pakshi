import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Collection } from "../schema/layout.ts";
import {
  emptyDraft,
  findContent,
  findEntry,
  storeDrafts,
  writeDraft,
  writeInto,
  type Entry,
  type EntryName,
  type Writing,
} from "./draft.ts";
import { refuseKeptFiles } from "./files.ts";
import { keepVersion } from "./versions.ts";

interface ToSave extends EntryName, Writing {
  /** The one that this changes, or `null` for a new entry. */
  readonly revision: string | null;
}

/** Whoever writes on after this long can't undo what they wrote before. */
const oneSitting = 3_600_000;

/**
 * Keeps the draft that somebody goes on with, if somebody else wrote it, or if they did so earlier.
 * Without it, a text that they spoil is gone.
 */
const keepBefore = Effect.fnUntraced(function* (
  collection: Collection,
  { id, draft, updated_at: at, updated_by: by }: Entry,
) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const isTheirs = by === (staff?.name ?? null);
  if (isTheirs && (yield* Clock.currentTimeMillis) - at < oneSitting) return [];
  const [same] = yield* sql`SELECT 1 FROM pakshi_versions
    WHERE collection = ${collection.name} AND entry = ${id} AND draft = ${writeDraft(draft)}`;
  return same ? [] : yield* keepVersion(collection, id, draft, { at, by, publishedIn: null });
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
  const entry = revision === null ? undefined : { ...(yield* findEntry(input)), revision };
  const before = entry?.draft ?? emptyDraft;
  const draft = yield* writeInto(collection, before, input);
  yield* refuseKeptFiles(collection, id, before, draft);
  const kept = entry ? yield* keepBefore(collection, entry) : [];
  return yield* storeDrafts(collection, [{ id, draft, before: entry }], kept);
});
