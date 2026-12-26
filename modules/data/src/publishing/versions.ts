import { checkLocked, withoutFiles } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Collections } from "../schema/collections.ts";
import { type Collection, fieldsOf } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { clockOf, titleOfValues } from "../titles/title.ts";
import { Draft, type EntryName, findContent, findEntry, storeDrafts, writeDraft } from "./draft.ts";
import { addressesOfDraft, filesOfDraft, ownerOf } from "./files.ts";
import { valuesIn } from "./values-in.ts";

const DraftText = Schema.fromJsonString(Draft);

const withoutFilesOf = ({ shared, languages, seo }: Draft, gone: ReadonlySet<string>): Draft => ({
  shared: withoutFiles(shared, gone),
  languages: Object.fromEntries(
    Object.entries(languages).map(([language, values]) => [language, withoutFiles(values, gone)]),
  ),
  seo: Object.fromEntries(
    Object.entries(seo).map(([language, { image, ...texts }]) => [
      language,
      { ...texts, ...(image && !gone.has(image[0]) && { image }) },
    ]),
  ),
});
const Version = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  languages: Schema.fromJsonString(Schema.Array(Schema.String)),
  made_at: Schema.Int,
  made_by: Schema.NullOr(Schema.String),
  published_at: Schema.NullOr(Schema.Int),
  was_planned: Schema.BooleanFromBit,
});

const most = 50;

/**
 * Keeps a draft as it is now: each time that it is published, and before somebody replaces it with
 * an earlier version, which visitors never saw.
 */
export const keepVersion = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  draft: Draft,
  {
    at,
    publishedIn,
    plannedBy,
  }: {
    readonly at: number;
    readonly publishedIn: readonly string[] | null;
    /** For one that goes online by itself now. */
    readonly plannedBy?: string | null | undefined;
  },
): Effect.fn.Return<readonly Statement<object>[], never, Database | Files | Call | Collections> {
  const { sql } = yield* Database;
  const files = yield* Files;
  const { staff, release } = yield* Call;
  const { languages } = release.definition;
  const { name } = collection;
  const values = valuesIn(collection, draft, publishedIn?.[0] ?? languages[0], languages[0]);
  // Everybody reads it later, in whatever language.
  const clock = clockOf(languages[0], release.definition);
  const collections = yield* Effect.orDie((yield* Collections).forStaff);
  const title = yield* Effect.orDie(titleOfValues(collections, name, values, languages[0], clock));
  const version = crypto.randomUUID();
  return [
    sql`INSERT INTO pakshi_versions
      (id, collection, entry, number, title, draft, languages, made_at, made_by, published_at,
        was_planned)
      SELECT ${version}, ${name}, ${id}, coalesce(max(number), 0) + 1, ${title}, ${writeDraft(draft)},
        ${JSON.stringify(publishedIn ?? [])}, ${at},
        ${plannedBy ?? staff?.name ?? null}, ${publishedIn === null ? null : at},
        ${Number(plannedBy !== undefined)}
      FROM pakshi_versions WHERE collection = ${name} AND entry = ${id}`,
    ...files.use(
      ownerOf.version({ collection: name, id }, version),
      filesOfDraft(draft),
      addressesOfDraft(draft),
    ),
  ];
});

/** Every version that is kept, the newest first. */
export const listVersions = Effect.fn("data.listVersions")(function* (name: EntryName) {
  const { sql } = yield* Database;
  yield* findEntry(name);
  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Version,
    execute: () => sql`SELECT number, title, languages, made_at, made_by, published_at, was_planned
      FROM pakshi_versions WHERE collection = ${name.collection} AND entry = ${name.id}
      ORDER BY number DESC LIMIT ${most}`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
});

/** The whole draft as it was in a version. */
export const findVersion = Effect.fnUntraced(function* ({
  collection,
  id,
  number,
}: EntryName & { readonly number: number }) {
  const { sql } = yield* Database;
  const [version] = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ draft: DraftText }),
    execute: () => sql`SELECT draft FROM pakshi_versions
      WHERE collection = ${collection} AND entry = ${id} AND number = ${number}`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  return (
    version?.draft ??
    (yield* staffRefusal("not_found", forStaff.said("version.gone"), { collection }))
  );
});

/**
 * Makes the draft what it was in a version. Visitors see it once staff publish it. If the draft had
 * something that no version has, it is kept as one, so that the way back is the same.
 */
export const restoreVersion = Effect.fn("data.restoreVersion")(function* (
  input: EntryName & { readonly number: number; readonly revision: string },
) {
  const { sql } = yield* Database;
  const collection = yield* findContent(input.collection);
  const entry = yield* findEntry(input);
  const { draft } = entry;
  const version = yield* findVersion(input);
  // It has every price as it was then.
  const { languages } = (yield* Call).release.definition;
  for (const language of languages)
    yield* checkLocked(
      fieldsOf(collection.definition),
      valuesIn(collection, draft, language, languages[0]),
      valuesIn(collection, version, language, languages[0]),
    );
  const same = yield* sql`SELECT 1 FROM pakshi_versions
    WHERE collection = ${input.collection} AND entry = ${input.id} AND draft = ${writeDraft(draft)}`;
  const keep = same.length
    ? []
    : yield* keepVersion(collection, input.id, draft, {
        at: yield* Clock.currentTimeMillis,
        publishedIn: null,
      });
  const { id, revision } = input;
  // Somebody can have deleted a picture of it from the library since.
  const named = filesOfDraft(version);
  const there = yield* (yield* Files).describe(named, { private: false });
  const gone = new Set(named.filter((file) => !there.has(file)));
  return yield* storeDrafts(
    collection,
    [
      {
        id,
        draft: gone.size ? withoutFilesOf(version, gone) : version,
        before: { ...entry, revision },
      },
    ],
    keep,
  );
});
