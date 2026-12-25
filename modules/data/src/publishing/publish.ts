import { problemsIn, refuseProblems, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { rememberPlace } from "../capacity/guards.ts";
import { capacitiesOf } from "../capacity/rules.ts";
import { withoutHidden } from "../conditions/hidden.ts";
import { Seo } from "../reading/pages.ts";
import { orRefuse } from "../refusals.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { savingRules } from "../writing/rules.ts";
import { divide } from "../writing/saving.ts";
import { toStatement } from "../writing/steps.ts";
import { chooseAddresses, takeAddresses, withSlugs } from "./addresses.ts";
import { compareWithLive } from "./changed.ts";
import {
  filesOfDraft,
  findContent,
  findEntry,
  unchanged,
  writeDraft,
  type Draft,
  type Entry,
  type EntryName,
} from "./draft.ts";
import { withoutDeleted } from "./existing.ts";
import { inTheWay } from "./in-the-way.ts";
import { tellSite } from "./tell-site.ts";
import { isTranslated, valuesIn } from "./values-in.ts";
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
      collection: name,
    });
  // In the order of the site, so that a slug for all languages comes from the first.
  const chosen = known.filter((language) => languages.includes(language));
  const values = yield* withoutDeleted(
    collection,
    new Map(chosen.map((language) => [language, valuesIn(collection, draft, language, known[0])])),
  );
  const problems = [...values].flatMap(([language, stored]) =>
    problemsIn(fieldsOf(definition), withoutHidden(collection, stored)).map((problem) =>
      known.length > 1 ? { ...problem, language } : problem,
    ),
  );
  yield* refuseProblems(name, problems);
  return values;
});

/** Shows a draft to everybody, in all chosen languages at once. */
export const publish = Effect.fn("data.publish")(function* (input: ToPublish) {
  const collection = yield* findContent(input.collection);
  const entry = yield* findEntry(input);
  const values = yield* finished(collection, entry.draft, input.languages);
  const attempt = publishValues(collection, input, entry, values);
  return yield* attempt.pipe(
    // Somebody took the slug that Pakshi was about to give, so it makes another.
    Effect.retry({ times: 3, while: (error) => error._tag === "SlugTaken" && error.isMade }),
    Effect.catchTag("SlugTaken", ({ refusal, addresses }) =>
      Effect.flatMap(whoHasIt(input, addresses, refusal), Effect.fail),
    ),
    Effect.catchTag("Refusal", (refusal) =>
      refusal.code === "full"
        ? Effect.flatMap(inTheWay(collection, input.id, values, refusal), Effect.fail)
        : Effect.fail(refusal),
    ),
  );
});

class SlugTaken extends Schema.TaggedError<SlugTaken, { readonly brand: unique symbol }>(
  "@repo/data/SlugTaken",
)("SlugTaken", {
  refusal: Refusal,
  /** Pakshi made the slug, so it can make another. */
  isMade: Schema.Boolean,
  addresses: Schema.Array(
    Schema.Struct({ field: Schema.String, language: Schema.String, slug: Schema.String }),
  ),
}) {}

const publishValues = Effect.fnUntraced(function* (
  collection: Collection,
  { id, revision, imported }: ToPublish,
  { draft, live: liveBefore }: Entry,
  finishedValues: ReadonlyMap<string, Stored>,
) {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  const toRun = yield* toStatement;
  const isUnchanged = yield* unchanged;
  const { staff } = yield* Call;
  const collections = yield* (yield* Collections).all;
  const now = yield* Clock.currentTimeMillis;
  const { name } = collection;
  const entry = { collection: name, id };
  const table = identifier(collection.table);
  const run = (text: string, bound: readonly (string | number | null)[] = []) =>
    sql.unsafe<object>(text, bound);

  const addresses = yield* chooseAddresses(collection, id, finishedValues);
  const values = new Map(
    [...finishedValues].map(([language, stored]) => [
      language,
      withSlugs(collection, stored, language, addresses),
    ]),
  );
  const languages = [...values.keys()];
  const { live, changed } = yield* compareWithLive(draft, liveBefore, languages);

  const rows = [...values].map(([language, stored]) => {
    const { columns, more } = divide(collection.fields.values(), stored);
    const seo = writeSeo(draft.seo[language] ?? {});
    return { language, columns, more: more ?? "{}", seo };
  });
  const shown = rows.flatMap(({ language, columns, more, seo }) => {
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

  const version = crypto.randomUUID();
  const statements: readonly Statement<object>[] = [
    isUnchanged(entry, revision),
    ...capacitiesOf(collections, collection).map((capacity) =>
      run(rememberPlace(capacity, "e.id = ?"), [id]),
    ),
    ...(yield* takeAddresses(collection, id, addresses, now)),
    ...shown,
    ...shareValues(collection, values).map(({ text, bound }) =>
      run(text, [...bound, id, JSON.stringify(languages)]),
    ),
    sql`INSERT INTO pakshi_versions
      (id, collection, entry, number, draft, languages, published_at, published_by)
      SELECT ${version}, ${name}, ${id}, coalesce(max(number), 0) + 1, ${writeDraft(draft)},
        ${JSON.stringify(languages)}, ${now}, ${staff?.name ?? null}
      FROM pakshi_versions WHERE collection = ${name} AND entry = ${id}`,
    sql`UPDATE pakshi_entries SET revision = ${crypto.randomUUID()}, publish_at = NULL,
      publish_languages = NULL, publish_problem = NULL, live = ${live}, changed = ${changed}
      WHERE collection = ${name} AND id = ${id}`,
    ...files.use(versionOwner(name, id, version), filesOfDraft(draft)),
    ...(imported ? [] : yield* tellSite(collection, id, rows, now)),
    sql`INSERT INTO pakshi_touched (collection, id, change, fields)
      VALUES (${name}, ${id}, 'saved', ${JSON.stringify(["id", ...collection.fields.keys()])})`,
    ...savingRules(collections, collection, new Set()).map(toRun),
    run("DELETE FROM pakshi_touched"),
    run("DELETE FROM pakshi_places_before"),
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

export const versionOwner = (collection: string, id: string, version: string) => ({
  collection,
  id: `${id}/version/${version}`,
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
