import { checkLocked, withoutFiles } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { chooseLanguage } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { type Collection, fieldsOf } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { clockOf, inheritsScopedTitle, titleOfValues, titlesOfValues } from "../titles/title.ts";
import {
  Draft,
  type EntryName,
  findContent,
  findEntry,
  findRevision,
  type Entry,
  type Plan,
  type SavedEntry,
  storeDrafts,
  writeDraft,
} from "./draft.ts";
import { addressesOfDraft, filesOfDraft, ownerOf } from "./files.ts";
import { readOnline } from "./online.ts";
import { inPlace, valuesIn, withLanguageOf } from "./values-in.ts";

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
  revision: Schema.String,
  scheduled: Schema.NullOr(
    Schema.fromJsonString(Schema.Struct({ at: Schema.Int, timeZone: Schema.String })),
  ),
});
const readVersions = rowsOf(Schema.Struct({ ...Version.fields, draft: Schema.NullOr(DraftText) }));
const readDrafts = rowsOf(Schema.Struct({ draft: DraftText }));

/** What a list has of those that were published. */
const most = 50;
/** Far more than anybody goes back through. */
const mostReplaced = 50;

/** Who made a version, and when. */
interface Made {
  readonly revision: string;
  readonly at: number;
  readonly name: string | null;
  /** The account of a colleague. */
  readonly id: string | null;
}

const addVersion = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  draft: Draft,
  made: Made,
  rest: {
    readonly publishedIn: readonly string[];
    readonly publishedAt: number | null;
    readonly replacedAt: number | null;
    readonly plan?: Plan | undefined;
  },
): Effect.fn.Return<readonly Statement<object>[], never, Database | Files | Call | Collections> {
  const { sql } = yield* Database;
  const files = yield* Files;
  const { release } = yield* Call;
  const { languages } = release.definition;
  const { name } = collection;
  const { publishedIn, publishedAt, replacedAt, plan } = rest;
  const values = valuesIn(collection, draft, publishedIn[0] ?? languages[0], languages);
  // Everybody reads it later, in whatever language.
  const clock = clockOf(languages[0], release.definition);
  const collections = yield* Effect.orDie(Collections.forStaff);
  const title = yield* Effect.orDie(titleOfValues(collections, name, values, languages[0], clock));
  const version = crypto.randomUUID();
  return [
    // Expiring a draft must never let an old history link select a different version.
    sql`UPDATE pakshi_entries SET last_version = last_version + 1
      WHERE collection = ${name} AND id = ${id}`,
    sql`INSERT INTO pakshi_versions
      (id, collection, entry, number, title, draft, languages, made_at, made_by, made_by_id,
        published_at, replaced_at, revision, scheduled)
      SELECT ${version}, ${name}, ${id}, last_version, ${title}, ${writeDraft(draft)},
        ${JSON.stringify(publishedIn)}, ${made.at}, ${made.name}, ${made.id}, ${publishedAt},
        ${replacedAt}, ${made.revision}, ${plan ? JSON.stringify({ at: plan.at, timeZone: plan.timeZone }) : null}
      FROM pakshi_entries WHERE collection = ${name} AND id = ${id}`,
    ...files.use(
      ownerOf.version({ collection: name, id }, version),
      filesOfDraft(draft),
      addressesOfDraft(draft),
    ),
  ];
});

/** Keeps the draft and the staff decision that put it online. */
export const keepPublished = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  draft: Draft,
  {
    at,
    publishedIn,
    revision,
    plan,
  }: {
    readonly at: number;
    readonly publishedIn: readonly string[];
    readonly revision: string;
    readonly plan: Plan | undefined;
  },
) {
  const { staff } = yield* Call;
  const made = plan
    ? { at, revision: plan.revision, name: plan.by, id: plan.byId }
    : { at, revision, name: staff?.name ?? null, id: staff?.id ?? null };
  const rest = { publishedIn, publishedAt: at, replacedAt: null, plan };
  return yield* addVersion(collection, id, draft, made, rest);
});

const readOld = rowsOf(Schema.Struct({ id: Schema.String }));

/** The statements that forget some kept drafts, with the files that only they had. */
export const forgetDrafts = Effect.fnUntraced(function* (
  drafts: readonly (EntryName & { readonly version: string })[],
) {
  const { sql } = yield* Database;
  const files = yield* Files;
  const ids = drafts.map(({ version }) => version);
  return [
    ...drafts.flatMap(({ version, ...name }) => files.use(ownerOf.version(name, version), [])),
    sql<object>`DELETE FROM pakshi_versions WHERE ${isOneOf(sql, "id", ids)}`,
  ];
});

/** Keeps a draft that something else takes the place of, and only the newest of those. */
export const keepReplaced = Effect.fnUntraced(function* (collection: Collection, entry: Entry) {
  const { sql } = yield* Database;
  const { name } = collection;
  const { id, draft } = entry;
  const old = yield* readOld(sql`SELECT id FROM pakshi_versions
    WHERE collection = ${name} AND entry = ${id} AND published_at IS NULL
    ORDER BY number DESC LIMIT -1 OFFSET ${mostReplaced - 1}`).pipe(Effect.orDie);
  const replacedAt = yield* Clock.currentTimeMillis;
  const made = {
    at: entry.updated_at,
    revision: entry.draft_revision,
    name: entry.updated_by,
    id: entry.updated_by_id,
  };
  const rest = { publishedIn: [], publishedAt: null, replacedAt };
  return [
    ...(yield* forgetDrafts(old.map((one) => ({ collection: name, id, version: one.id })))),
    ...(yield* addVersion(collection, id, draft, made, rest)),
  ];
});

/** What was published, and between them the drafts that are kept for a while. The newest is first. */
export const listVersions = Effect.fn("data.listVersions")(function* (name: EntryName) {
  const { sql } = yield* Database;
  yield* findEntry(name);
  const isIts = sql`collection = ${name.collection} AND entry = ${name.id}`;
  const collections = yield* Collections.forStaff;
  const collection = collections.get(name.collection);
  const source = collection && inheritsScopedTitle(collections, collection);
  // Another staff member may have saved this title with access to a different target.
  const versions =
    yield* readVersions(sql`SELECT number, title, languages, made_at, made_by, published_at,
      revision, scheduled, ${sql.literal(source ? "draft" : "NULL")} AS draft
    FROM pakshi_versions WHERE ${isIts} AND (published_at IS NULL OR number IN (
      SELECT number FROM pakshi_versions WHERE ${isIts} AND published_at IS NOT NULL
      ORDER BY number DESC LIMIT ${most}))
    ORDER BY number DESC`);
  if (!collection || !source) return versions;
  const { definition } = (yield* Call).release;
  const { languages } = definition;
  const entries = versions.map(({ draft, languages: published }) =>
    draft
      ? {
          name: collection.name,
          values: valuesIn(collection, draft, published[0] ?? languages[0], languages),
        }
      : undefined,
  );
  const titles = yield* titlesOfValues(
    collections,
    entries,
    languages[0],
    clockOf(languages[0], definition),
  );
  return versions.map((version, index) => ({ ...version, title: titles[index] ?? "" }));
});

/** The whole draft as it was in a version. */
export const findVersion = Effect.fnUntraced(function* ({
  collection,
  id,
  number,
}: EntryName & { readonly number: number }) {
  const { sql } = yield* Database;
  const [version] = yield* readDrafts(sql`SELECT draft FROM pakshi_versions
      WHERE collection = ${collection} AND entry = ${id} AND number = ${number}`);
  return (
    version?.draft ??
    (yield* staffRefusal("not_found", forStaff.said("version.gone"), { collection }))
  );
});

const readNumbers = rowsOf(Schema.Struct({ number: Schema.Int }));

/** Reuse the newest identical version so undo doesn't use another history slot. */
export const keepForRestore = Effect.fnUntraced(function* (collection: Collection, entry: Entry) {
  const { sql } = yield* Database;
  const [same] = yield* readNumbers(sql`SELECT number FROM pakshi_versions
    WHERE collection = ${collection.name} AND entry = ${entry.id} AND draft = ${writeDraft(entry.draft)}
    ORDER BY number DESC LIMIT 1`);
  if (same) return { number: same.number, statements: [] };
  return { number: entry.last_version + 1, statements: yield* keepReplaced(collection, entry) };
});

export const restoreVersion = Effect.fn("data.restoreVersion")(function* (
  input: SavedEntry & { readonly number: number; readonly language?: string | undefined },
) {
  const entry = yield* findRevision(input);
  const version = yield* findVersion(input);
  if (input.language === undefined) return yield* replaceDraft(input, entry, version);
  const language = yield* chooseLanguage(input.language);
  const { languages } = (yield* Call).release.definition;
  const collection = yield* findContent(input.collection);
  const draft = withLanguageOf(collection, entry.draft, version, { language, languages });
  return yield* replaceDraft(input, entry, draft);
});

export const discard = Effect.fn("data.discard")(function* (input: SavedEntry) {
  const entry = yield* findRevision(input);
  const { languages } = (yield* Call).release.definition;
  const live = languages.filter((language) => language in entry.live);
  if (!live.length)
    return yield* staffRefusal("condition", forStaff.said("publish.notOnline"), {
      collection: input.collection,
    });
  const online = yield* readOnline(input, live);
  const collection = yield* findContent(input.collection);
  const kept = inPlace(collection, entry.draft, { language: languages[0], languages });
  const draft: Draft = {
    shared: online.shared,
    languages: { ...kept.languages, ...online.languages },
    seo: { ...kept.seo, ...online.seo },
  };
  // Visitors see this draft, also where a release has moved a field since they got it.
  const asItIs = Object.fromEntries(live.map((language) => [language, [null, null]] as const));
  return yield* replaceDraft(input, entry, draft, { draft, live: { ...entry.live, ...asItIs } });
});

/** Returns the exact version to use for undo, even when an earlier snapshot already matched. */
const replaceDraft = Effect.fnUntraced(function* (
  input: EntryName,
  entry: Entry,
  version: Draft,
  /** What to compare it with, to say what visitors don't see yet. */
  beside: Pick<Entry, "draft" | "live"> = entry,
) {
  const collection = yield* findContent(input.collection);
  const { draft } = entry;
  // It has every price as it was then.
  const { languages } = (yield* Call).release.definition;
  for (const language of languages)
    yield* checkLocked(
      fieldsOf(collection.definition),
      valuesIn(collection, draft, language, languages),
      valuesIn(collection, version, language, languages),
    );
  const { number, statements } = yield* keepForRestore(collection, entry);
  const { id } = input;
  // Somebody can have deleted a picture of it from the library since.
  const named = filesOfDraft(version);
  const there = yield* (yield* Files).describe(named, { private: false });
  const gone = new Set(named.filter((file) => !there.has(file)));
  yield* storeDrafts(
    collection,
    [
      {
        id,
        draft: gone.size ? withoutFilesOf(version, gone) : version,
        before: { ...entry, ...beside },
      },
    ],
    statements,
  );
  return number;
});
