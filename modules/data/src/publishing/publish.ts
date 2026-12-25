import { isTranslated } from "@repo/definition";
import { problemsIn, refuseProblems, type Stored } from "@repo/fields";
import type { Files } from "@repo/files";
import { Call, Database, type Events, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { rememberPlace } from "../capacity/guards.ts";
import { capacitiesOf } from "../capacity/rules.ts";
import { withoutHidden } from "../conditions/hidden.ts";
import { PublishedChanges } from "../published-changes.ts";
import { Seo } from "../reading/pages.ts";
import { orRefuse } from "../refusals.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { savingRules } from "../writing/rules.ts";
import { divide } from "../writing/saving.ts";
import { toStatement } from "../writing/steps.ts";
import { type Address, chooseAddresses, takeAddresses, withSlugs } from "./addresses.ts";
import { compareWithLive } from "./changed.ts";
import {
  findContent,
  noEntry,
  readEntries,
  unchanged,
  type Draft,
  type Entry,
  type EntryName,
} from "./draft.ts";
import { withoutDeleted } from "./existing.ts";
import { inTheWay } from "./in-the-way.ts";
import { tellSite } from "./tell-site.ts";
import { valuesIn } from "./values-in.ts";
import { keepVersion } from "./versions.ts";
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
}

export const writeSeo = Schema.encodeSync(Schema.fromJsonString(Seo));

/** The finished values of each language, or a refusal that lists what is missing. */
export const finished = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  languages: readonly string[],
) {
  const { languages: known } = (yield* Call).release.definition;
  const { name, definition } = collection;
  const unknown = languages.find((language) => !known.includes(language));
  if (unknown !== undefined || !languages.length)
    return yield* new Refusal({
      code: "invalid",
      message: `Choose the languages to publish from ${known.join(", ")}.`,
      words: { en: "Choose a language.", fr: "Choisissez une langue." },
      collection: name,
    });
  // In the order of the site, so that a slug for all languages comes from the first.
  const chosen = known.filter((language) => languages.includes(language));
  const values = yield* withoutDeleted(
    collection,
    new Map(chosen.map((language) => [language, valuesIn(collection, draft, language, known[0])])),
  );
  const problems = [...values].flatMap(([language, stored]) =>
    problemsIn(fieldsOf(definition), withoutHidden(collection, stored, language)).map((problem) =>
      known.length > 1 ? { ...problem, language } : problem,
    ),
  );
  yield* refuseProblems(name, problems);
  return values;
});

/** An entry that has everything that it needs to be published. */
interface Ready extends ToPublish {
  readonly entry: Entry;
  readonly values: ReadonlyMap<string, Stored>;
}

/** Without a revision, it is the draft that is there when this starts. */
type AsItIsNow = Omit<ToPublish, "revision"> & Partial<Pick<ToPublish, "revision">>;

const queriesAtOnce = 6;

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
      const values = yield* finished(collection, entry.draft, input.languages);
      const ready: Ready = { revision: entry.revision, ...input, entry, values };
      return ready;
    }),
    { concurrency: queriesAtOnce },
  );
});

/** Shows a draft to everybody, in all chosen languages at once. */
export const publish = Effect.fn("data.publish")(function* (input: ToPublish) {
  const collection = yield* findContent(input.collection);
  const ready = yield* prepare(collection, [input]);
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
  yield* publishReady(collection, yield* prepare(collection, inputs)).pipe(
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
      language: Schema.String,
      slug: Schema.String,
    }),
  ),
}) {}

const publishReady = (collection: Collection, ready: readonly Ready[]) =>
  publishValues(collection, ready).pipe(
    // Somebody took the slug that Pakshi was about to give, so it makes another.
    Effect.retry({ times: 3, while: (error) => error._tag === "SlugTaken" && error.isMade }),
  );

const publishValues = Effect.fnUntraced(function* (
  collection: Collection,
  ready: readonly Ready[],
) {
  const { sql, batch } = yield* Database;
  const toRun = yield* toStatement;
  const isUnchanged = yield* unchanged;
  const collections = yield* (yield* Collections).all;
  const now = yield* Clock.currentTimeMillis;
  const { name } = collection;
  const ids = JSON.stringify(ready.map(({ id }) => id));

  const addresses = yield* chooseAddresses(collection, ready);
  const shown = yield* Effect.forEach(ready, (one) => showEntry(collection, one, addresses, now));
  const statements: readonly Statement<object>[] = [
    ...ready.map(({ id, revision }) => isUnchanged({ collection: name, id }, revision)),
    ...capacitiesOf(collections, collection).map((capacity) =>
      sql.unsafe<object>(rememberPlace(capacity, "e.id IN (SELECT value FROM json_each(?))"), [
        ids,
      ]),
    ),
    ...(yield* takeAddresses(collection, addresses, now)),
    ...shown.flat(),
    ...(yield* (yield* PublishedChanges)(
      sql`SELECT ${name} AS collection, value AS id FROM json_each(${ids})`,
    )),
    sql`INSERT INTO pakshi_touched (collection, id, change, fields)
      SELECT ${name}, value, 'saved', ${JSON.stringify(["id", ...collection.fields.keys()])}
      FROM json_each(${ids})`,
    ...savingRules(collections, collection, new Set()).map(toRun),
    sql`DELETE FROM pakshi_touched`,
    sql`DELETE FROM pakshi_places_before`,
  ];
  yield* batch(statements).pipe(
    Effect.catchTag("RuleBroken", orRefuse),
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
  { id, imported, entry, values: finishedValues }: Ready,
  addresses: readonly Address[],
  now: number,
): Effect.fn.Return<
  readonly Statement<object>[],
  SqlError,
  Call | Collections | Database | Events | Files
> {
  const { sql } = yield* Database;
  const { name } = collection;
  const table = identifier(collection.table);
  const { draft } = entry;
  const run = (text: string, bound: readonly (string | number | null)[] = []) =>
    sql.unsafe<object>(text, bound);

  const values = new Map(
    [...finishedValues].map(([language, stored]) => [
      language,
      withSlugs(collection, id, stored, language, addresses),
    ]),
  );
  const languages = [...values.keys()];
  const { live, changed, rewritten } = yield* compareWithLive(draft, entry.live, languages);

  const rows = [...values].map(([language, stored]) => {
    const { columns, more } = divide(collection.fields.values(), stored);
    const seo = writeSeo(draft.seo[language] ?? {});
    return { language, columns, more: more ?? "{}", seo };
  });
  const shown = rows.map(({ language, columns, more, seo }) => {
    const all = [["seo", seo], ["more", more], ...columns] as const;
    const names = all.map(([column]) => identifier(column));
    const replace = names.map((column) =>
      column === '"more"'
        ? "more = json_patch(more, excluded.more)"
        : `${column} = excluded.${column}`,
    );
    const publishedAt = imported?.publishedAt ?? null;
    if (publishedAt !== null) replace.push("published_at = excluded.published_at");
    return run(
      `INSERT INTO ${table} (id, language, published_at, ${names.join(", ")})
        VALUES (?, ?, ?, ${names.map(() => "?").join(", ")})
        ON CONFLICT (id, language) DO UPDATE SET ${replace.join(", ")}`,
      [id, language, publishedAt ?? now, ...all.map(([, value]) => value)],
    );
  });

  return [
    ...shown,
    ...shareValues(collection, values).map(({ text, bound }) =>
      run(text, [...bound, id, JSON.stringify(languages)]),
    ),
    ...(yield* keepVersion(collection, id, draft, { at: now, publishedIn: languages })),
    sql`UPDATE pakshi_entries SET revision = ${crypto.randomUUID()}, publish_at = NULL,
      publish_languages = NULL, publish_problem = NULL, live = ${live}, changed = ${changed},
      rewritten = ${rewritten}
      WHERE collection = ${name} AND id = ${id}`,
    ...(imported ? [] : yield* tellSite(collection, id, rows, now)),
  ];
});

/** Brings what all languages share to those that aren't published again now. */
function shareValues(collection: Collection, values: ReadonlyMap<string, Stored>) {
  const [stored] = values.values();
  const shared = [...collection.fields.values()].filter(({ field }) => !isTranslated(field));
  const { columns, more } = divide(shared, stored ?? {});
  const set = [
    ...columns.map(([key]) => `${identifier(key)} = ?`),
    ...(more === null ? [] : ["more = json_patch(more, ?)"]),
  ];
  if (!set.length) return [];
  return [
    {
      text: `UPDATE ${identifier(collection.table)} SET ${set.join(", ")}
        WHERE id = ? AND language NOT IN (SELECT value FROM json_each(?))`,
      bound: [...columns.map(([, value]) => value), ...(more === null ? [] : [more])],
    },
  ];
}
