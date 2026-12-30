import { differsByLanguage } from "@repo/definition";
import { type Stored, textOf } from "@repo/fields";
import { Call, Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { chooseAddresses, withOthersOnline, withSlugs } from "../publishing/addresses.ts";
import type { Draft } from "../publishing/draft.ts";
import { changesElsewhere, type Elsewhere } from "../publishing/elsewhere.ts";
import { writeSeo } from "../reading/pages.ts";
import { present } from "../reading/present.ts";
import { columnsOf, readSaved, type SavedRow, slugsInPath, storedIn } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { savedAs } from "../writing/saving.ts";
import { askSite, hasCheck, refusalOf, type ToCheck } from "./ask-site.ts";

/** An entry that is finished, with what each language would show. */
interface GoingOut {
  readonly isNew?: boolean;
  readonly id: string;
  readonly out: Draft;
  readonly values: ReadonlyMap<string, Stored>;
}

/**
 * What the languages show then that are online and don't go out now. They get what all languages
 * share, such as a new photo. One in which nothing changes isn't there.
 */
const alsoChanged = Effect.fnUntraced(function* (
  collection: Collection,
  { values }: GoingOut,
  elsewhere: readonly Elsewhere[],
  online: readonly SavedRow[],
) {
  const { languages } = (yield* Call).release.definition;
  const [first = {}] = values.values();
  const shared = Object.fromEntries(
    [...collection.fields.values()].flatMap(({ key, field }) =>
      differsByLanguage(field) || !(key in first) ? [] : [[key, first[key] ?? null] as const],
    ),
  );
  return online.flatMap((row): readonly (readonly [string, Stored])[] => {
    const language = textOf(row.language);
    if (values.has(language) || !languages.includes(language)) return [];
    const now = storedIn(collection, row);
    const own = elsewhere.find((one) => one.language === language);
    const next: Stored = { ...now, ...shared, ...own?.values };
    const isSame = Object.entries(next).every(
      ([key, value]) => JSON.stringify(value ?? null) === JSON.stringify(now[key] ?? null),
    );
    return isSame ? [] : [[language, next]];
  });
});

/** What the site refuses of an entry, in each language that changes for visitors. */
const findRefused = Effect.fnUntraced(function* (
  collection: Collection,
  going: GoingOut,
  elsewhere: readonly Elsewhere[],
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const { id, out } = going;
  const online = yield* readSaved(sql`
    SELECT ${sql.literal(columnsOf(collection, "e", true))}
    FROM ${sql(collection.table)} e WHERE e.id = ${id}`);
  const others = online.map((row) => textOf(row.language));
  const addresses = yield* chooseAddresses(collection, [
    withOthersOnline(collection, going, others),
  ]);
  const slugs = slugsInPath(collection).map((name) => collection.fields.get(name)?.key ?? "");
  const next = [...going.values, ...(yield* alsoChanged(collection, going, elsewhere, online))].map(
    ([language, stored]) => [language, withSlugs(id, stored, language, addresses)] as const,
  );
  const there = new Map([
    ...online.map((row) => [textOf(row.language), storedIn(collection, row)] as const),
    ...next,
  ]);
  const languages = JSON.stringify(
    [...there].map(([language, stored]) => [
      language,
      ...slugs.map((key) => textOf(stored[key] ?? null) || id),
    ]),
  );
  const rows = next.map(([language, stored]): SavedRow => {
    const before = online.find((row) => row.language === language);
    return {
      ...savedAs(collection, stored),
      id,
      language,
      published_at: before?.published_at ?? now,
      seo: going.values.has(language)
        ? writeSeo(out.seo[language] ?? {})
        : (before?.seo ?? writeSeo({})),
      languages,
    };
  });
  const shown = { withPrivate: true, whole: true };
  const entries = yield* present(collection, rows, shown);
  const before = yield* present(collection, online, shown);
  return yield* askSite(
    collection,
    rows.map(({ language }, at): ToCheck => ({
      language: textOf(language),
      entry: entries[at] ?? {},
      before: before[online.findIndex((row) => row.language === language)] ?? null,
    })),
  );
});

/** Check all affected translations, including those that only receive shared changes. */
export const checkContent = Effect.fnUntraced(function* (collection: Collection, going: GoingOut) {
  const { id, out, values } = going;
  const elsewhere = going.isNew
    ? []
    : yield* changesElsewhere(collection, {
        collection: collection.name,
        id,
        draft: out,
        values,
      });
  if (yield* hasCheck(collection.name)) {
    const refused = yield* findRefused(collection, going, elsewhere);
    if (refused.length) return yield* yield* refusalOf(collection, refused);
  }
  return elsewhere;
});
