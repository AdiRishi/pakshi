import { Files } from "@repo/files";
import { Call, checkPage, Database, hash, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DraftsInput, Row } from "../contract/index.ts";
import { readFilter } from "../reading/filter.ts";
import { readPageOf } from "../reading/page.ts";
import { present } from "../reading/present.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { type Collection, fieldsOf } from "../schema/layout.ts";
import { savedAs } from "../writing/saving.ts";
import { deleteEntry } from "./delete-entry.ts";
import { type Draft, type Entry, findContent, findEntry, noEntry, readEntries } from "./draft.ts";
import { filesOfDraft } from "./files.ts";
import { saveDraft } from "./save-draft.ts";
import { draftsOf } from "./summary.ts";
import { valuesIn } from "./values-in.ts";

type By = NonNullable<DraftsInput<"save">["by"]>;

/** One key always leads to the same draft, so nothing has to be kept for it. */
export const idOf = ({ name }: Pick<Collection, "name">, by: By) =>
  "id" in by
    ? Effect.succeed(by.id)
    : Effect.map(hash(name, by.key), (text) =>
        text.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/u, "$1-$2-$3-$4-$5"),
      );

const readKnown = rowsOf(
  Schema.Struct({
    revision: Schema.String,
    deleted_at: Schema.NullOr(Schema.Int),
    is_staffs: Schema.BooleanFromBit,
  }),
);

/** The draft that somebody's code goes on with, by its revision. `null` if this one is new. */
const findBefore = Effect.fnUntraced(function* (collection: Collection, by: By, id: string) {
  const { sql } = yield* Database;
  const { name, definition } = collection;
  const [known] = yield* readKnown(sql`SELECT revision, deleted_at, is_staffs
    FROM pakshi_entries WHERE collection = ${name} AND id = ${id}`);
  if (!known) return "key" in by || definition.made === "single" ? null : yield* noEntry(name);
  if ("id" in by) return known.deleted_at === null ? known.revision : yield* noEntry(name);
  if (known.deleted_at === null && !known.is_staffs) return known.revision;
  const did = known.deleted_at === null ? "changed" : "deleted";
  return yield* new Refusal({
    code: "condition",
    message: `Staff have ${did} the draft of ${name} with the key "${by.key}", so create leaves it as it is.`,
    fix:
      did === "changed"
        ? "It is theirs from then on. To write into it all the same, call update with its ID."
        : "Catch this refusal if your code meets the same thing again.",
    collection: name,
  });
});

/** The draft in one language as the site's code reads it. What isn't written yet is `null`. */
const show = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly { readonly id: string; readonly draft: Draft }[],
  {
    language: asked,
    withPrivate,
    whole,
  }: Pick<DraftsInput<"get">, "language" | "withPrivate"> & { readonly whole: boolean },
) {
  const { languages } = (yield* Call).release.definition;
  const language = yield* chooseLanguage(asked);
  const fields = fieldsOf(collection.definition);
  const slugs = Object.keys(fields).filter((name) => fields[name]?.kind === "slug");
  const rows = yield* present(
    collection,
    entries.map(({ id, draft }) => ({
      ...savedAs(collection, valuesIn(collection, draft, language, languages)),
      id,
      language,
      // Every row has one, and only the fields are in the answer.
      published_at: 0,
    })),
    { withPrivate, whole, needs: (name) => name in fields },
  );
  return rows.map(({ id = "", ...row }): Row => ({
    id,
    ...Object.fromEntries(Object.entries(row).filter(([name]) => name in fields)),
    // A page without an address of its own has its ID there, and a draft has none yet.
    ...Object.fromEntries(slugs.flatMap((name) => (row[name] === id ? [[name, null]] : []))),
  }));
});

/** The picture that code sends again is the one that the draft has, so a job doesn't fill the library. */
const withFilesOf = Effect.fnUntraced(function* (collection: string, id: string) {
  const files = yield* Files;
  const entry = (yield* readEntries(collection, [id])).get(id);
  const known = entry ? filesOfDraft(entry.draft) : [];
  return Files.of({
    ...files,
    save: Effect.fnUntraced(function* (file, accepts) {
      return (
        (yield* files.findSame(file, known).pipe(Effect.orDie)) ??
        (yield* files.save(file, accepts))
      );
    }),
  });
});

/** Writes a draft that staff publish. */
export const saveFromCode = Effect.fn("drafts.save")(function* ({
  collection: name,
  by,
  language,
  values,
  withPrivate,
}: DraftsInput<"save">) {
  const collection = yield* findContent(name);
  const id = by ? yield* idOf(collection, by) : crypto.randomUUID();
  const revision = by && (yield* findBefore(collection, by, id));
  yield* saveDraft({ collection: name, id, revision, language, values }).pipe(
    Effect.provideServiceEffect(Files, withFilesOf(name, id)),
  );
  const entry = yield* findEntry({ collection: name, id });
  const [saved = {}] = yield* show(collection, [entry], { language, withPrivate, whole: true });
  return saved;
});

export const getDraft = Effect.fn("drafts.get")(function* (input: DraftsInput<"get">) {
  const collection = yield* findContent(input.collection);
  const id = yield* idOf(collection, input.by);
  const entry = (yield* readEntries(collection.name, [id])).get(id);
  if (!entry) return null;
  const [found = null] = yield* show(collection, [entry], { ...input, whole: true });
  return found;
});

const readIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.String })));

export const listDrafts = Effect.fn("drafts.list")(function* (input: DraftsInput<"list">) {
  const { where, orderBy, withPrivate } = input;
  const found = yield* findContent(input.collection);
  const language = yield* chooseLanguage(input.language);
  const collection = draftsOf(found, language);
  const collections = yield* (yield* Collections).all;
  const { rows, nextCursor, total } = yield* readPageOf({
    ...(yield* checkPage(input)),
    collection,
    columns: "e.id",
    wanted: yield* readFilter(collection, where, { collections, asked: { language } }),
    orderBy,
    newest: "updatedAt",
    withPrivate,
    list: ["drafts"],
  });
  const ids = (yield* readIds(rows).pipe(Effect.orDie)).map(({ id }) => id);
  const entries = yield* readEntries(found.name, ids);
  const inOrder = ids.flatMap((id): readonly Entry[] => {
    const entry = entries.get(id);
    return entry ? [entry] : [];
  });
  return { items: yield* show(found, inOrder, { ...input, whole: false }), nextCursor, total };
});

const isOffline = (live: Entry["live"]) => !Object.keys(live).length;

/** Deletes a draft that visitors never see. Staff can still bring it back for 30 days. */
export const deleteDraft = Effect.fn("drafts.delete")(function* ({
  collection,
  id,
}: DraftsInput<"delete">) {
  yield* findContent(collection);
  const { live, publish_at: plannedFor, revision } = yield* findEntry({ collection, id });
  if (!isOffline(live) || plannedFor !== null)
    return yield* new Refusal({
      code: "condition",
      message: `This entry of ${collection} is ${isOffline(live) ? "planned" : "online"}, and only staff take it off the website.`,
      collection,
    });
  yield* deleteEntry({ collection, id, revision });
});
