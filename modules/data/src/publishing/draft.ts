import type { FieldDefinition, Json } from "@repo/definition";
import { Files } from "@repo/files";
import { Call, Database, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { Row } from "../contract/index.ts";
import { Seo } from "../reading/pages.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { orRefuse, refuseIf } from "../refusals.ts";
import { findCollection } from "../schema/collections.ts";
import { fieldsOf, isContent, keyOf, type Collection } from "../schema/layout.ts";
import { filesIn, storedOr } from "../values/decode.ts";
import { encode, type Stored } from "../values/encode.ts";
import { refuseProblems } from "../values/problems.ts";
import { compareWithLive, Live } from "./changed.ts";
import { summaryOf } from "./summary.ts";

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
  /** Why Pakshi couldn't publish it when its time came. */
  publish_problem: Schema.NullOr(Schema.String),
});
export type Entry = typeof Entry.Type;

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

const readEntry = Effect.fnUntraced(function* ({ collection, id }: EntryName) {
  const { sql } = yield* Database;
  const [entry] = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Entry,
    execute:
      () => sql`SELECT id, draft, live, revision, publish_at, publish_languages, publish_problem
      FROM pakshi_entries WHERE collection = ${collection} AND id = ${id} AND deleted_at IS NULL`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  return entry;
});

export const findEntry = Effect.fnUntraced(function* (name: EntryName) {
  const entry = yield* readEntry(name);
  if (entry) return entry;
  return yield* new Refusal({
    code: "not_found",
    message: `${name.collection} has no entry with this ID.`,
    collection: name.collection,
  });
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
          collection,
        }),
        `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM pakshi_entries
          WHERE collection = ? AND id = ? AND revision = ? AND deleted_at IS NULL)`,
        [collection, id, revision],
      ),
);

export const isTranslated = (field: FieldDefinition) =>
  "translated" in field && field.translated === true;

/**
 * The values of an entry in one language. A field that became translated has its old value in the
 * first language, and one that no longer is keeps the text of the first language.
 */
export function valuesIn(
  { definition }: Collection,
  { shared, languages }: Draft,
  language: string,
  first: string,
): Stored {
  const values = Object.entries(fieldsOf(definition)).map(([name, field]): [string, Json] => {
    const key = keyOf(name, field);
    const value = isTranslated(field)
      ? (languages[language]?.[key] ?? (language === first ? shared[key] : undefined))
      : (shared[key] ?? languages[first]?.[key]);
    return [key, value ?? storedOr(name, field, {})];
  });
  return Object.fromEntries(values);
}

/** The files that a draft or a version names, in any language. */
export const filesOfDraft = ({ definition }: Collection, { shared, languages, seo }: Draft) => {
  const fields = fieldsOf(definition);
  const values = [shared, ...Object.values(languages)].flatMap((stored) => filesIn(fields, stored));
  const pictures = Object.values(seo).flatMap(({ image }) => (image ? [image[0]] : []));
  return [...new Set([...values.map(({ id }) => id), ...pictures])];
};

export const emptyDraft: Draft = { shared: {}, languages: {}, seo: {} };

interface ToSave extends EntryName {
  readonly language: string | null;
  /** Only the fields that changed, in wire form. */
  readonly values: Row;
  readonly seo?: Seo;
  /** The one that this changes, or `null` for a new entry. */
  readonly revision: string | null;
}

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
  const language = yield* chooseLanguage(input.language);
  const fields = fieldsOf(definition);
  const { stored, problems } = yield* encode(fields, input.values);
  yield* refuseProblems(name, problems);

  const entry = input.revision === null ? null : yield* findEntry(input);
  const before = entry?.draft ?? emptyDraft;
  const translated = new Set(
    Object.entries(fields).flatMap(([field, options]) =>
      isTranslated(options) ? [keyOf(field, options)] : [],
    ),
  );
  const part = (isOfLanguage: boolean): Stored =>
    Object.fromEntries(
      Object.entries(stored).filter(([key]) => translated.has(key) === isOfLanguage),
    );
  const draft: Draft = {
    shared: { ...before.shared, ...part(false) },
    languages: {
      ...before.languages,
      [language]: { ...before.languages[language], ...part(true) },
    },
    seo: input.seo ? { ...before.seo, [language]: input.seo } : before.seo,
  };
  return yield* storeDraft(collection, input.id, draft, input.revision, entry?.live);
});

/** Replaces the whole draft and gives its new revision. */
export const storeDraft = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  draft: Draft,
  revision: string | null,
  live: Live = {},
) {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  const isUnchanged = yield* unchanged;
  const { staff } = yield* Call;
  const now = yield* Clock.currentTimeMillis;
  const next = crypto.randomUUID();
  const { name } = collection;
  const text = writeDraft(draft);
  const by = staff?.name ?? null;
  const summary = yield* summaryOf(collection, draft);
  const { changed } = yield* compareWithLive(draft, live);
  const save =
    revision === null
      ? [
          sql`INSERT INTO pakshi_entries
            (collection, id, draft, summary, revision, created_at, updated_at, updated_by)
            VALUES (${name}, ${id}, ${text}, ${summary}, ${next}, ${now}, ${now}, ${by})`,
        ]
      : [
          isUnchanged({ collection: name, id }, revision),
          sql`UPDATE pakshi_entries SET draft = ${text}, summary = ${summary},
            changed = ${changed}, revision = ${next}, updated_at = ${now}, updated_by = ${by}
            WHERE collection = ${name} AND id = ${id}`,
        ];
  yield* batch([...save, ...files.use(draftOwner(name, id), filesOfDraft(collection, draft))]).pipe(
    Effect.catchTag("RuleBroken", (broken) =>
      broken.kind === "unique"
        ? Effect.fail(
            new Refusal({
              code: "duplicate",
              message: `${name} has an entry with this ID already.`,
              collection: name,
            }),
          )
        : orRefuse(broken),
    ),
  );
  return { revision: next };
});

export const draftOwner = (collection: string, id: string) => ({ collection, id: `${id}/draft` });
