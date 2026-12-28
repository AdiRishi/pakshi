import { differsByLanguage, isOfShop, isTranslated } from "@repo/definition";
import { foldedValues, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, type Events, Refusal, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { withinCapacity } from "../capacity/guards.ts";
import { capacitiesOf } from "../capacity/rules.ts";
import { checkContent } from "../checks/content.ts";
import { published } from "../contract/published.ts";
import { queriesAtOnce } from "../queries.ts";
import { readTyped } from "../reading/links.ts";
import { writeSeo } from "../reading/pages.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { withoutPlan } from "../schema/tables.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { type Part, toPart } from "../writing/parts.ts";
import { referenceRules } from "../writing/rules.ts";
import { divide } from "../writing/saving.ts";
import {
  type Address,
  chooseAddresses,
  takeAddresses,
  withOthersOnline,
  withSlugs,
} from "./addresses.ts";
import { checkAbove, settle } from "./below.ts";
import { compareWithLive } from "./changed.ts";
import {
  changedSince,
  emptyDraft,
  findContent,
  languagesWith,
  noEntry,
  readEntries,
  unchanged,
  writeDraft,
  type Draft,
  type Entry,
  type EntryName,
  type Plan,
} from "./draft.ts";
import { changesElsewhere } from "./elsewhere.ts";
import { addressesOfDraft, filesOfDraft, keepInLibrary, ownerOf } from "./files.ts";
import { finished } from "./finished.ts";
import { inTheWay } from "./in-the-way.ts";
import { onlyIn, readOnline } from "./online.ts";
import { savePublication } from "./products.ts";
import { stepOf } from "./step.ts";
import { tellSite } from "./tell-site.ts";
import { withoutGone } from "./values-in.ts";
import { keepPublished } from "./versions.ts";
import { whoHasIt } from "./who-has-it.ts";

export interface ToPublish extends EntryName {
  /** The languages that go out now. What all languages share changes in the others as well. */
  readonly languages: readonly string[];
  readonly revision: string;
  /**
   * For an entry of another website: when it went online there, or `null` for now. The site doesn't
   * hear about it, because it is no news.
   */
  readonly imported?: { readonly publishedAt: number | null };
  /** Its time has come, so what somebody planned goes out and not the draft of today. */
  readonly scheduled?: { readonly plan: Plan; readonly draft: Draft };
}

/** An entry that has everything that it needs to be published. */
export interface Ready extends ToPublish {
  readonly entry: Pick<Entry, "draft" | "live" | "draft_revision"> &
    Partial<Pick<Entry, "planned" | "dated_at">>;
  /** What visitors get. */
  readonly out: Draft;
  readonly values: ReadonlyMap<string, Stored>;
  /** The languages of a copy whose pages leave out what they left out in the original. */
  readonly lacking?: readonly string[];
  /** The same batch makes the entry. */
  readonly isNew?: boolean;
}

/** Without a revision, it is the draft that is there when this starts. */
type AsItIsNow = Omit<ToPublish, "revision"> & Partial<Pick<ToPublish, "revision">>;

/** Nobody else gets an answer from the site's object while a batch runs. */
const mostStatements = 800;

/** For the rules of the site and the addresses that all of them share. */
const reserved = 80;

/**
 * How many new entries with this draft fit into one batch. Each needs the statements of
 * `draftsToStore` and of `showEntry`, and two for each address.
 */
export const mostNew = Effect.fnUntraced(function* (
  { definition }: Collection,
  draft: Draft,
  languages: readonly string[],
) {
  const { events } = (yield* Call).release.definition.handlers;
  const addresses = Object.values(fieldsOf(definition))
    .filter(({ kind }) => kind === "slug")
    .reduce((sum, slug) => sum + (isTranslated(slug) ? languages.length : 1), 0);
  // For the draft, the version and what visitors see. The library hears of it twice.
  const files = filesOfDraft(draft).length || addressesOfDraft(draft).length ? 3 * 3 + 2 : 3;
  const forEachLanguage = events.length ? 2 : 1;
  const forEach = 4 + files + 2 * addresses + forEachLanguage * languages.length;
  return Math.floor((mostStatements - reserved) / forEach);
});

/** The same draft with links that follow the pages of the site whose addresses somebody typed. */
const withPages = Effect.fnUntraced(function* <D extends Draft | null>(draft: D) {
  if (!draft) return draft;
  const { shared, languages, seo } = draft;
  const lead = yield* readTyped([shared, ...Object.values(languages)]);
  const inEach = Object.entries(languages).map(
    ([language, own]) => [language, lead(own, language)] as const,
  );
  return { shared: lead(shared), languages: Object.fromEntries(inEach), seo };
});

/** Makes sure that all of them are finished. */
const prepare = Effect.fnUntraced(function* (collection: Collection, inputs: readonly AsItIsNow[]) {
  const entries = yield* readEntries(
    collection.name,
    inputs.map(({ id }) => id),
  );
  return yield* Effect.forEach(
    inputs,
    Effect.fnUntraced(function* (input) {
      const entry = entries.get(input.id) ?? (yield* noEntry(collection.name));
      if (input.revision !== undefined && input.revision !== entry.revision)
        return yield* changedSince(collection.name);
      const languages = input.scheduled
        ? input.scheduled.plan.languages
        : yield* languagesWith(collection, input.languages);
      const planned = input.scheduled ? yield* withPages(input.scheduled.draft) : null;
      const written = yield* withPages(entry.draft);
      const out = withoutGone(collection, planned ?? written);
      // What somebody took out of the draft since the plan can still come back with its words.
      const draft = planned ? written : out;
      const values = yield* finished(collection, out, languages);
      const ready: Ready = {
        revision: entry.revision,
        ...input,
        languages,
        entry: { ...entry, draft },
        out,
        values,
      };
      return ready;
    }),
    { concurrency: queriesAtOnce },
  );
});

/** Shows a draft to everybody, in all chosen languages at once. */
export const publish = Effect.fn("data.publish")(function* (input: ToPublish) {
  const collection = yield* findContent(input.collection);
  const ready = yield* prepare(collection, [input]);
  for (const one of ready) yield* checkContent(collection, one);
  return yield* publishReady(collection, ready).pipe(
    Effect.catchTag("SlugTaken", ({ refusal, addresses }) =>
      Effect.flatMap(whoHasIt(input, addresses, refusal), Effect.fail),
    ),
    Effect.catchTag("Refusal", (refusal) =>
      refusal.code === "full"
        ? Effect.flatMap(
            inTheWay(collection, input.id, ready[0]?.values ?? new Map(), refusal),
            Effect.fail,
          )
        : Effect.fail(refusal),
    ),
  );
});

/** Shows some drafts of a collection to everybody, all or none. */
export const publishTogether = Effect.fnUntraced(function* (
  collection: Collection,
  inputs: readonly AsItIsNow[],
) {
  const ready = yield* prepare(collection, inputs);
  for (const one of ready) yield* checkContent(collection, one);
  yield* publishReady(collection, ready).pipe(
    Effect.catchTag("SlugTaken", ({ refusal }) => Effect.fail(refusal)),
  );
});

class SlugTaken extends Schema.TaggedError<SlugTaken, { readonly brand: unique symbol }>(
  "@repo/data/SlugTaken",
)("SlugTaken", {
  refusal: Refusal,
  /** Pakshi made a slug, so it can make another. */
  isMade: Schema.Boolean,
  addresses: Schema.Array(
    Schema.Struct({
      entry: Schema.String,
      field: Schema.String,
      key: Schema.String,
      language: Schema.String,
      slug: Schema.String,
    }),
  ),
}) {}

/** Shows all of them or none. `first` comes before them in the same transaction. */
export const publishReady = (
  collection: Collection,
  ready: readonly Ready[],
  first: readonly Part[] = [],
) =>
  publishValues(collection, ready, first).pipe(
    // Somebody took the slug that Pakshi was about to give, so it makes another.
    Effect.retry({ times: 3, while: (error) => error._tag === "SlugTaken" && error.isMade }),
  );

const publishValues = Effect.fnUntraced(function* (
  collection: Collection,
  ready: readonly Ready[],
  first: readonly Part[],
) {
  const { sql } = yield* Database;
  const run = yield* toPart;
  const isUnchanged = yield* unchanged;
  const collections = yield* Collections.all;
  const now = yield* Clock.currentTimeMillis;
  const { name } = collection;
  const ids = JSON.stringify(ready.map(({ id }) => id));

  const { languages } = (yield* Call).release.definition;
  const isOnline = ({ live }: Ready["entry"]) => languages.filter((one) => one in live);
  const addresses = yield* chooseAddresses(
    collection,
    ready.map((one) => withOthersOnline(collection, one, isOnline(one.entry))),
  );
  yield* checkAbove(collection, addresses);
  const shown = yield* Effect.forEach(ready, (one) => showEntry(collection, one, addresses, now));
  const targets = [{ text: "e.id IN (SELECT value FROM json_each(?))", values: [ids] }];
  const limits = capacitiesOf(collections, collection).map((capacity) => ({ capacity, targets }));
  const before = [
    ...first,
    ...ready.flatMap(({ id, revision, isNew }) =>
      isNew ? [] : [isUnchanged({ collection: name, id }, revision)],
    ),
  ];
  const writes: readonly Part[] = [
    ...(yield* takeAddresses(collection, addresses, now)),
    ...shown.flat(),
    {
      look: settle(
        collection,
        ready.map(({ id }) => id),
        addresses,
        now,
      ),
    },
    sql`INSERT INTO pakshi_touched (collection, id, change, fields)
      SELECT ${name}, value, 'saved', ${JSON.stringify([...collection.fields.keys()])}
      FROM json_each(${ids})`,
  ];
  const after: readonly Part[] = [
    ...referenceRules(collections, collection).map(run),
    sql`DELETE FROM pakshi_touched`,
    {
      look: tell(published, "changed", {
        entries: ready.map(({ id }) => ({ collection: name, id })),
      }),
    },
  ];
  if (before.length + writes.length + after.length > mostStatements)
    return yield* new Refusal({
      code: "too_many",
      message: `${ready.length} entries of ${name} are too many for one batch.`,
      fix: "Publish fewer at once.",
      says: forStaff.said("publish.tooMany"),
      collection: name,
    });
  yield* savePublication(
    name,
    ready.flatMap(({ id, imported }) => (imported ? [] : [id])),
    [...before, ...withinCapacity(limits, writes), ...after],
  ).pipe(
    Effect.catchTag("Refusal", (refusal): Effect.Effect<never, Refusal | SlugTaken> =>
      refusal.code === "duplicate"
        ? new SlugTaken({
            refusal,
            addresses,
            isMade: addresses.some(({ isMade }) => isMade),
          })
        : Effect.fail(refusal),
    ),
  );
});

/** What changes for one entry. */
const showEntry = Effect.fnUntraced(function* (
  collection: Collection,
  {
    id,
    imported,
    scheduled,
    isNew = false,
    entry,
    out,
    lacking: lacksAlready = [],
    values: finishedValues,
  }: Ready,
  addresses: readonly Address[],
  now: number,
): Effect.fn.Return<
  readonly Statement<object>[],
  SqlError | Refusal,
  Call | Collections | Database | Events | Files
> {
  const { sql } = yield* Database;
  const files = yield* Files;
  const { name } = collection;
  const table = identifier(collection.table);
  const run = (text: string, bound: readonly (string | number | null)[] = []) =>
    sql.unsafe<object>(text, bound);

  const values = new Map(
    [...finishedValues].map(([language, stored]) => [
      language,
      withSlugs(id, stored, language, addresses),
    ]),
  );
  const languages = [...values.keys()];
  const [first] = (yield* Call).release.definition.languages;
  const shownNow = onlyIn(languages, out);
  const others = Object.keys(entry.live).filter((language) => !languages.includes(language));
  const online = others.length ? yield* readOnline({ collection: name, id }, others) : emptyDraft;
  // Without what they share, which is the same in all languages from now on.
  const elsewhere = { ...online, shared: {} };

  const inOthers = isNew
    ? []
    : yield* changesElsewhere(collection, { collection: name, id, draft: out, values });
  const { live, changed, rewritten } = yield* compareWithLive(collection, entry.draft, entry, {
    draft: out,
    languages,
    online,
    elsewhere: new Map(inOthers.map(({ language, words }) => [language, words])),
  });
  const lacking = JSON.stringify([
    ...lacksAlready,
    ...inOthers.flatMap(({ language, left }) => (left.length ? [language] : [])),
  ]);

  const rows = [...values].map(([language, stored]) => {
    const { columns, more, folded } = divide(collection.fields.values(), stored);
    const seo = writeSeo(out.seo[language] ?? {});
    return { language, columns, folded, more: more ?? "{}", seo };
  });
  const shown = rows.map(({ language, columns, more, folded, seo }) => {
    const all = [["seo", seo], ["more", more], ["folded", folded], ...columns] as const;
    const names = all.map(([column]) => identifier(column));
    const replace = names.map((column) =>
      column === '"more"' || column === '"folded"'
        ? `${column} = json_patch(${column}, excluded.${column})`
        : `${column} = excluded.${column}`,
    );
    const publishedAt = imported?.publishedAt ?? entry.dated_at ?? null;
    if (publishedAt !== null) replace.push("published_at = excluded.published_at");
    return run(
      `INSERT INTO ${table} (id, language, published_at, ${names.join(", ")})
        VALUES (?, ?, ?, ${names.map(() => "?").join(", ")})
        ON CONFLICT (id, language) DO UPDATE SET ${replace.join(", ")}`,
      [id, language, publishedAt ?? now, ...all.map(([, value]) => value)],
    );
  });

  const revision = crypto.randomUUID();
  return [
    ...shown,
    ...(isNew ? [] : shareValues(collection, values)).map(({ text, bound }) =>
      run(text, [...bound, id, JSON.stringify(languages)]),
    ),
    ...inOthers.map((one) =>
      run(
        `UPDATE ${table} SET more = json_patch(more, ?), folded = json_patch(folded, ?) WHERE id = ? AND language = ?`,
        [
          JSON.stringify(one.values),
          JSON.stringify(foldedValues(one.values, collection.fields.values())),
          id,
          one.language,
        ],
      ),
    ),
    ...(yield* keepPublished(collection, id, out, {
      at: now,
      publishedIn: languages,
      revision: entry.draft_revision,
      plan: scheduled?.plan,
    })),
    // Somebody can have asked for a review of what they changed after the plan.
    sql`UPDATE pakshi_entries SET revision = ${revision}, ${sql.literal(withoutPlan)},
      draft = ${writeDraft(entry.draft)}, publish_problem = NULL, review = ${scheduled ? sql.literal("review") : null}, live = ${live},
      changed = ${changed}, rewritten = ${rewritten}, lacking = ${lacking},
      last_step = ${yield* stepOf(scheduled ? "due" : "publish")}
      WHERE collection = ${name} AND id = ${id}`,
    ...(imported
      ? [
          sql`UPDATE pakshi_imported SET saved_revision = ${revision}
            WHERE collection = ${name} AND entry = ${id}`,
        ]
      : []),
    ...(entry.planned ? files.use(ownerOf.plan({ collection: name, id }), []) : []),
    ...files.use(
      ownerOf.online({ collection: name, id }),
      [...new Set([shownNow, elsewhere].flatMap(filesOfDraft))],
      [shownNow, elsewhere].flatMap(addressesOfDraft),
    ),
    ...(yield* keepInLibrary(collection, shownNow, first)),
    ...(imported || isOfShop(name) ? [] : yield* tellSite(collection, id, rows, { now, isNew })),
  ];
});

/** Brings what all languages share to those that aren't published again now. */
function shareValues(collection: Collection, values: ReadonlyMap<string, Stored>) {
  const [stored] = values.values();
  const shared = [...collection.fields.values()].filter(({ field }) => !differsByLanguage(field));
  const { columns, more, folded } = divide(shared, stored ?? {});
  const set = [
    ...columns.map(([key]) => `${identifier(key)} = ?`),
    ...(more === null ? [] : ["more = json_patch(more, ?)"]),
    ...(folded === "{}" ? [] : ["folded = json_patch(folded, ?)"]),
  ];
  if (!set.length) return [];
  return [
    {
      text: `UPDATE ${identifier(collection.table)} SET ${set.join(", ")}
        WHERE id = ? AND language NOT IN (SELECT value FROM json_each(?))`,
      bound: [
        ...columns.map(([, value]) => value),
        ...(more === null ? [] : [more]),
        ...(folded === "{}" ? [] : [folded]),
      ],
    },
  ];
}
