import { fieldsIn, isSameEverywhere } from "@repo/definition";
import { SaidSchema } from "@repo/definition/schema";
import { checkLocked, encode, refuseProblems, Stored, withHiddenValues } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, isOneOf, Refusal, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { readTyped } from "../reading/links.ts";
import { Seo } from "../reading/pages.ts";
import { checkLinkChanges, replaceableLinks } from "../reading/references.ts";
import { chooseLanguage, isStaffWork } from "../reading/scope.ts";
import { findCollection } from "../schema/collections.ts";
import { type Collection, fieldsOf, isContent } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { pointsInto } from "../titles/references.ts";
import { type Part, saveAll } from "../writing/parts.ts";
import { refusePrivateLoss } from "../writing/replacement.ts";
import { compareWithLive, isSameIn, Live } from "./changed.ts";
import { addressesOfDraft, filesOfDraft, keepInLibrary, ownerOf } from "./files.ts";
import { summaryOf } from "./summary.ts";
import { valuesIn, withChanges, withKnown } from "./values-in.ts";

/** What staff have written, finished or not. */
export const Draft = Schema.Struct({
  /** What is the same in every language. */
  shared: Stored,
  languages: Schema.Record(Schema.String, Stored),
  seo: Schema.Record(Schema.String, Seo),
});
export type Draft = typeof Draft.Type;
const DraftText = Schema.fromJsonString(Draft);
export const writeDraft = Schema.encodeSync(DraftText);

export const Plan = Schema.fromJsonString(
  Schema.Struct({
    at: Schema.Int,
    timeZone: Schema.String,
    revision: Schema.String,
    languages: Schema.Array(Schema.String),
    checked: Schema.optionalKey(
      Schema.Struct({
        order: Schema.NonEmptyArray(Schema.String),
        keys: Schema.Record(Schema.String, Schema.Array(Schema.String)),
      }),
    ),
    by: Schema.NullOr(Schema.String),
    byId: Schema.NullOr(Schema.String),
  }),
);
export type Plan = typeof Plan.Type;

const Entry = Schema.Struct({
  id: Schema.String,
  draft: DraftText,
  live: Schema.fromJsonString(Live),
  /** Another one after every change, so that two people can't overwrite each other. */
  revision: Schema.String,
  last_version: Schema.Int,
  draft_revision: Schema.String,
  offline_at: Schema.NullOr(Schema.Int),
  plan: Schema.NullOr(Plan),
  /** What goes online then. */
  planned: Schema.NullOr(DraftText),
  updated_at: Schema.Int,
  updated_by: Schema.NullOr(Schema.String),
  /** Their account, because two colleagues can have one name. */
  updated_by_id: Schema.NullOr(Schema.String),
  /** The date that staff chose for it, in every language and also when it comes online again. */
  dated_at: Schema.NullOr(Schema.Int),
});
export type Entry = typeof Entry.Type;

/** A publication or withdrawal supersedes the plan only in the languages it covers. */
export const remainingPlan = Effect.fnUntraced(function* (
  { plan, planned, draft }: Pick<Entry, "plan" | "planned" | "draft">,
  covered: readonly string[],
) {
  if (!plan || !planned) return null;
  const languages = plan.languages.filter((language) => !covered.includes(language));
  if (!languages.length) return null;
  const { sql } = yield* Database;
  const isOld = !isSameIn(languages, planned, draft);
  const checked = plan.checked && {
    ...plan.checked,
    keys: Object.fromEntries(
      Object.entries(plan.checked.keys).filter(([language]) => languages.includes(language)),
    ),
  };
  return sql`plan = ${JSON.stringify({ ...plan, languages, checked })},
    plan_is_old = ${Number(isOld)}`;
});

const readRows = rowsOf(Entry);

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

/** Validate before expanding the scope of pages whose fields are all shared. */
export const chosenLanguages = Effect.fnUntraced(function* (
  { name }: Collection,
  languages: readonly string[],
) {
  const { languages: known } = (yield* Call).release.definition;
  if (!languages.length || languages.some((one) => !known.includes(one)))
    return yield* new Refusal({
      code: "invalid",
      message: `Choose the languages to publish from ${known.join(", ")}.`,
      says: forStaff.said("publish.chooseLanguage"),
      collection: name,
    });
  return { known, chosen: known.filter((one) => languages.includes(one)) };
});

export const languagesWith = Effect.fnUntraced(function* (
  collection: Collection,
  languages: readonly string[],
) {
  const { known, chosen } = yield* chosenLanguages(collection, languages);
  return isSameEverywhere(collection.definition) ? known : chosen;
});

/** Those with these IDs that are there. */
export const readEntries = Effect.fnUntraced(function* (
  collection: string,
  ids: readonly string[],
) {
  const { sql } = yield* Database;
  const entries =
    yield* readRows(sql`SELECT id, draft, live, revision, last_version, draft_revision, offline_at, plan, planned,
        updated_at, updated_by, updated_by_id, dated_at
      FROM pakshi_entries WHERE collection = ${collection} AND deleted_at IS NULL
        AND ${isOneOf(sql, "id", ids)}`);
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

export interface SavedEntry extends EntryName {
  readonly revision: string;
}

export const changedSince = (collection: string) =>
  new Refusal({
    code: "condition",
    message: "Somebody else has changed this entry in the meantime.",
    fix: "Open it again to see their changes.",
    says: forStaff.said("draft.changed"),
    collection,
  });

export const findRevision = Effect.fnUntraced(function* (input: SavedEntry) {
  const entry = yield* findEntry(input);
  if (entry.revision !== input.revision) return yield* changedSince(input.collection);
  return entry;
});

/** Refuses if somebody else has changed the entry in the meantime. */
export const unchanged = Effect.map(
  Database,
  ({ sql }) =>
    ({ collection, id }: EntryName, revision: string): Part => ({
      refusal: changedSince(collection),
      broken: sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM pakshi_entries
        WHERE collection = ${collection} AND id = ${id} AND revision = ${revision}
          AND deleted_at IS NULL)`,
    }),
);

export const emptyDraft: Draft = { shared: {}, languages: {}, seo: {} };

export interface Writing {
  readonly language: string | null;
  /** Only the fields that changed, in wire form. */
  readonly values: Row;
  readonly seo?: Seo;
}

/** The same draft with links that follow the pages of the site whose addresses somebody typed. */
export const withPages = Effect.fnUntraced(function* (draft: Draft) {
  const { shared, languages, seo } = draft;
  const lead = yield* readTyped([shared, ...Object.values(languages)]);
  const inEach = Object.entries(languages).map(
    ([language, own]) => [language, lead(own, language)] as const,
  );
  return { shared: lead(shared), languages: Object.fromEntries(inEach), seo };
});

/** A draft with what somebody wrote in one language. Nothing is saved yet. */
export const writeInto = Effect.fnUntraced(function* (
  collection: Collection,
  before: Draft,
  written: Writing,
  source: Pick<Entry, "live" | "planned"> | { readonly generated: Set<string> } | undefined,
  /** Where else the amounts stand that they bring and don't see, such as in the original of a copy. */
  elsewhere: readonly Stored[] = [],
) {
  const { name, definition } = collection;
  const language = yield* chooseLanguage(written.language);
  const { languages } = (yield* Call).release.definition;
  const saysIn = (one: string) => valuesIn(collection, before, one, languages);
  const was = saysIn(language);
  const fields = fieldsOf(definition);
  // Whoever copies a text from another language brings the amounts in it, also those that they
  // don't see.
  const others = languages.filter((one) => one !== language).map(saysIn);
  const { actor, files: sent } = yield* Call;
  const known = sent.length ? filesOfDraft(before) : [];
  const files = yield* Files;
  // What stands in a place already isn't stored again there, so a job doesn't fill the library.
  const same = known.length
    ? yield* Effect.forEach(sent, (file) => files.findSame(file, known))
    : [];
  const importing = source && "generated" in source;
  const generated = importing ? source.generated : undefined;
  const mayInherit =
    source && (importing || source.planned !== null || Object.keys(source.live).length > 0);
  const aligned = mayInherit ? new Map<string, Stored>() : undefined;
  const values = yield* withHiddenValues(
    fields,
    withKnown(fields, written.values, was, same, aligned),
    was,
    importing ? undefined : yield* replaceableLinks(fields, was),
    [...others, ...elsewhere],
  );
  const { stored, problems } = yield* encode(fields, values, { aligned, generated });
  yield* refuseProblems(name, problems);
  const draft: Draft = {
    ...withChanges(collection, before, stored, { language, languages }),
    seo: written.seo ? { ...before.seo, [language]: written.seo } : before.seo,
  };
  const after = valuesIn(collection, draft, language, languages);
  yield* checkLocked(fields, was, after, { mayBring: true });
  if (source && !importing && actor === "business") {
    // A cleared group can read back as an empty group with defaults.
    const replaced = Object.fromEntries(
      Object.entries(fields).filter(([name]) => (values[name] ?? null) !== null),
    );
    yield* refusePrivateLoss(collection, fieldsIn(replaced, language), was, after);
  }
  return yield* withPages(draft);
});

/** A whole draft that replaces what is there. */
interface ToStore {
  readonly id: string;
  readonly draft: Draft;
  /** The entry that this changes. A new one has none. */
  readonly before?: Pick<Entry, "revision" | "draft" | "live" | "planned" | "plan"> | undefined;
}

/** What replaces some drafts, and the revision that those get. */
export const draftsToStore = Effect.fnUntraced(function* (
  collection: Collection,
  drafts: readonly ToStore[],
  source: "site" | "import" = "site",
) {
  const { sql } = yield* Database;
  const files = yield* Files;
  const isUnchanged = yield* unchanged;
  const { staff } = yield* Call;
  const now = yield* Clock.currentTimeMillis;
  const { name } = collection;
  const by = staff?.name ?? null;
  const byId = staff?.id ?? null;
  const isStaffs = staff ? 1 : 0;
  const next = crypto.randomUUID();
  const save = Effect.fnUntraced(function* ({ id, draft, before }: ToStore) {
    const text = writeDraft(draft);
    const { summary, folded } = yield* summaryOf(collection, draft);
    const use = [
      ...files.use(
        ownerOf.draft({ collection: name, id }),
        filesOfDraft(draft),
        addressesOfDraft(draft),
      ),
      ...(yield* keepInLibrary(collection, draft)),
    ];
    if (!before)
      return [
        sql<object>`INSERT INTO pakshi_entries
          (collection, id, draft, summary, folded, revision, draft_revision, created_at, updated_at, updated_by,
            updated_by_id, is_staffs)
          VALUES (${name}, ${id}, ${text}, ${summary}, ${folded}, ${next}, ${next}, ${now}, ${now}, ${by}, ${byId},
            ${isStaffs})`,
        ...use,
      ];
    const { live, changed, rewritten } = yield* compareWithLive(collection, draft, before);
    const { planned, plan } = before;
    const isPlanOld =
      planned !== null && plan !== null && !isSameIn(plan.languages, planned, draft);
    return [
      isUnchanged({ collection: name, id }, before.revision),
      sql<object>`UPDATE pakshi_entries SET draft = ${text}, summary = ${summary}, folded = ${folded},
        live = ${live}, changed = ${changed}, rewritten = ${rewritten}, revision = ${next}, draft_revision = ${next},
        plan_is_old = ${Number(isPlanOld)}, updated_at = ${now}, updated_by = ${by},
        updated_by_id = ${byId}, is_staffs = max(is_staffs, ${isStaffs})
        WHERE collection = ${name} AND id = ${id}`,
      ...use,
    ];
  });
  const parts: Part[] = (yield* Effect.forEach(drafts, save)).flat();
  const call = yield* Call;
  const { languages, collections } = call.release.definition;
  const fields = fieldsOf(collection.definition);
  if (
    source !== "import" &&
    isStaffWork(call) &&
    pointsInto(fields, (to) => !!collections[to]?.staffScope)
  ) {
    const changed = drafts.flatMap(({ draft, before }) =>
      languages.map((language) => ({
        before: before ? valuesIn(collection, before.draft, language, languages) : {},
        after: valuesIn(collection, draft, language, languages),
      })),
    );
    parts.unshift({ look: checkLinkChanges(fields, changed) });
  }
  return { revision: next, parts };
});

/** Replaces some drafts, all or none. */
export const storeDrafts = Effect.fnUntraced(function* (
  collection: Collection,
  drafts: readonly ToStore[],
  /** What else has to happen, or nothing does. */
  also: readonly Part[] = [],
  source: "site" | "import" = "site",
) {
  const { revision, parts } = yield* draftsToStore(collection, drafts, source);
  yield* saveAll([...parts, ...also]);
  return { revision };
});
