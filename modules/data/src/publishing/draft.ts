import { isSameEverywhere } from "@repo/definition";
import { SaidSchema } from "@repo/definition/schema";
import { checkLocked, encode, namedFiles, refuseProblems, withHiddenAmounts } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, Refusal, type RuleBroken } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import type { Row } from "../contract/index.ts";
import { Seo } from "../reading/pages.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { orRefuse, refuseIf } from "../refusals.ts";
import { findCollection } from "../schema/collections.ts";
import { type Collection, fieldsOf, isContent } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { compareWithLive, isSameIn, Live } from "./changed.ts";
import { summaryOf } from "./summary.ts";
import { valuesIn, withChanges } from "./values-in.ts";

const Values = Schema.Record(Schema.String, Schema.Json);

/** What staff have written, finished or not. */
export const Draft = Schema.Struct({
  /** What is the same in every language. */
  shared: Values,
  languages: Schema.Record(Schema.String, Values),
  seo: Schema.Record(Schema.String, Seo),
});
export type Draft = typeof Draft.Type;
const DraftText = Schema.fromJsonString(Draft);
export const writeDraft = Schema.encodeSync(DraftText);

const Entry = Schema.Struct({
  id: Schema.String,
  draft: DraftText,
  live: Schema.fromJsonString(Live),
  /** Another one after every change, so that two people can't overwrite each other. */
  revision: Schema.String,
  publish_at: Schema.NullOr(Schema.Int),
  publish_languages: Schema.NullOr(Schema.fromJsonString(Schema.Array(Schema.String))),
  /** What goes online then. */
  planned: Schema.NullOr(DraftText),
  planned_by: Schema.NullOr(Schema.String),
});
export type Entry = typeof Entry.Type;

/** Why Pakshi couldn't publish an entry when its time came. Nobody knows yet who will read it. */
export const PublishProblem = Schema.fromJsonString(SaidSchema);

export interface EntryName {
  readonly collection: string;
  readonly id: string;
}

export const findContent = Effect.fnUntraced(function* (name: string) {
  const collection = yield* findCollection(name);
  if (isContent(collection.definition)) return collection;
  return yield* new Refusal({
    code: "invalid",
    message: `${name} has no drafts. Only content and single have them.`,
    collection: name,
  });
});

/** The languages that change together with these. */
export const languagesWith = Effect.fnUntraced(function* (
  { definition }: Collection,
  languages: readonly string[],
) {
  return isSameEverywhere(definition) ? (yield* Call).release.definition.languages : languages;
});

/** Those with these IDs that are there. */
export const readEntries = Effect.fnUntraced(function* (
  collection: string,
  ids: readonly string[],
) {
  const { sql } = yield* Database;
  const entries = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Entry,
    execute:
      () => sql`SELECT id, draft, live, revision, publish_at, publish_languages, planned, planned_by
      FROM pakshi_entries WHERE collection = ${collection} AND deleted_at IS NULL
        AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  return new Map(entries.map((entry) => [entry.id, entry]));
});

export const noEntry = (collection: string) =>
  new Refusal({
    code: "not_found",
    message: `${collection} has no entry with this ID.`,
    says: forStaff.said("gone"),
    collection,
  });

export const findEntry = Effect.fnUntraced(function* ({ collection, id }: EntryName) {
  const entry = (yield* readEntries(collection, [id])).get(id);
  return entry ?? (yield* noEntry(collection));
});

/** Stops a batch if somebody else has changed the entry in the meantime. */
export const unchanged = Effect.map(
  Effect.all([refuseIf, Database]),
  ([refuse]) =>
    ({ collection, id }: EntryName, revision: string) =>
      refuse(
        new Refusal({
          code: "condition",
          message: "Somebody else has changed this entry in the meantime.",
          fix: "Open it again to see their changes.",
          says: forStaff.said("draft.changed"),
          collection,
        }),
        `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM pakshi_entries
          WHERE collection = ? AND id = ? AND revision = ? AND deleted_at IS NULL)`,
        [collection, id, revision],
      ),
);

/** The files that a draft or a version names, in any language and for any release. */
export const filesOfDraft = ({ shared, languages, seo }: Draft) => {
  const pictures = Object.values(seo).flatMap(({ image }) => (image ? [image[0]] : []));
  const values = [shared, ...Object.values(languages)].flatMap(namedFiles);
  return [...new Set([...values, ...pictures])];
};

export const emptyDraft: Draft = { shared: {}, languages: {}, seo: {} };

interface Writing {
  readonly language: string | null;
  /** Only the fields that changed, in wire form. */
  readonly values: Row;
  readonly seo?: Seo;
}

interface ToSave extends EntryName, Writing {
  /** The one that this changes, or `null` for a new entry. */
  readonly revision: string | null;
}

/** A draft with what somebody wrote in one language. Nothing is saved yet. */
export const writeInto = Effect.fnUntraced(function* (
  collection: Collection,
  before: Draft,
  written: Writing,
) {
  const { name, definition } = collection;
  const language = yield* chooseLanguage(written.language);
  const { languages } = (yield* Call).release.definition;
  const [first] = languages;
  const saysIn = (one: string) => valuesIn(collection, before, one, first);
  const was = saysIn(language);
  const fields = fieldsOf(definition);
  // Whoever copies a text from another language brings the amounts in it, also those that they
  // don't see.
  const others = languages.filter((one) => one !== language).map(saysIn);
  const values = yield* withHiddenAmounts(fields, written.values, was, others);
  const { stored, problems } = yield* encode(fields, values);
  yield* refuseProblems(name, problems);
  const draft: Draft = {
    ...withChanges(collection, before, stored, { language, first }),
    seo: written.seo ? { ...before.seo, [language]: written.seo } : before.seo,
  };
  yield* checkLocked(fields, was, valuesIn(collection, draft, language, first), {
    mayBring: true,
  });
  return draft;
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
  const draft = yield* writeInto(collection, entry?.draft ?? emptyDraft, input);
  return yield* storeDrafts(collection, [{ id, draft, before: entry }]);
});

/** A whole draft that replaces what is there. */
interface ToStore {
  readonly id: string;
  readonly draft: Draft;
  /** The entry that this changes. A new one has none. */
  readonly before?:
    | Pick<Entry, "revision" | "draft" | "live" | "planned" | "publish_languages">
    | undefined;
}

/** The statements that replace some drafts, and the revision that those get. */
export const draftsToStore = Effect.fnUntraced(function* (
  collection: Collection,
  drafts: readonly ToStore[],
) {
  const { sql } = yield* Database;
  const files = yield* Files;
  const isUnchanged = yield* unchanged;
  const { staff } = yield* Call;
  const now = yield* Clock.currentTimeMillis;
  const { name } = collection;
  const by = staff?.name ?? null;
  const next = crypto.randomUUID();
  /** Somebody can take a language offline meanwhile, which doesn't change the revision. */
  const ofThoseLive = (live: string) => sql`(SELECT json_group_object(l.key,
    json(${live} -> ('$."' || l.key || '"'))) FROM json_each(pakshi_entries.live) l)`;
  const save = Effect.fnUntraced(function* ({ id, draft, before }: ToStore) {
    const text = writeDraft(draft);
    const summary = yield* summaryOf(collection, draft);
    const use = files.use(draftOwner(name, id), filesOfDraft(draft));
    if (!before)
      return [
        sql<object>`INSERT INTO pakshi_entries
          (collection, id, draft, summary, revision, created_at, updated_at, updated_by)
          VALUES (${name}, ${id}, ${text}, ${summary}, ${next}, ${now}, ${now}, ${by})`,
        ...use,
      ];
    const { live, changed, rewritten } = yield* compareWithLive(draft, before);
    const { planned, publish_languages: languages } = before;
    const isPlanOld = planned !== null && !isSameIn(languages ?? [], planned, draft);
    return [
      isUnchanged({ collection: name, id }, before.revision),
      sql<object>`UPDATE pakshi_entries SET draft = ${text}, summary = ${summary},
        live = ${ofThoseLive(live)}, changed = ${changed}, rewritten = ${rewritten}, revision = ${next},
        plan_is_old = ${Number(isPlanOld)}, updated_at = ${now}, updated_by = ${by}
        WHERE collection = ${name} AND id = ${id}`,
      ...use,
    ];
  });
  const statements = yield* Effect.forEach(drafts, save);
  return { revision: next, statements: statements.flat() };
});

/** What a batch with new drafts was refused for. */
export const orSavedBefore =
  ({ name }: Collection) =>
  (broken: RuleBroken) =>
    broken.kind === "unique"
      ? Effect.fail(
          new Refusal({
            code: "duplicate",
            message: `${name} has an entry with this ID already.`,
            says: forStaff.said("savedBefore"),
            collection: name,
            fields: ["id"],
          }),
        )
      : orRefuse(broken);

/** Replaces some drafts, all or none. */
export const storeDrafts = Effect.fnUntraced(function* (
  collection: Collection,
  drafts: readonly ToStore[],
  /** What else has to happen, or nothing does. */
  also: readonly Statement<object>[] = [],
) {
  const { batch } = yield* Database;
  const { revision, statements } = yield* draftsToStore(collection, drafts);
  yield* batch([...statements, ...also]).pipe(
    Effect.catchTag("RuleBroken", orSavedBefore(collection)),
  );
  return { revision };
});

/** What uses the files of the draft that somebody planned. */
export const planOwner = ({ collection, id }: EntryName) => ({ collection, id: `${id}/planned` });
const draftOwner = (collection: string, id: string) => ({ collection, id: `${id}/draft` });
