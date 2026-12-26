import { type Stored, textOf } from "@repo/fields";
import { Database, isOneOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { chooseAddresses, withSlugs } from "../publishing/addresses.ts";
import type { Draft } from "../publishing/draft.ts";
import { writeSeo } from "../reading/pages.ts";
import { present } from "../reading/present.ts";
import { columnsOf, readSaved, type SavedRow, slugsInPath } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { divide } from "../writing/saving.ts";
import { askSite, hasCheck, refusalOf, type ToCheck } from "./ask-site.ts";

/** An entry that is finished, with what each language would show. */
export interface GoingOut {
  readonly id: string;
  readonly out: Pick<Draft, "seo">;
  readonly values: ReadonlyMap<string, Stored>;
}

/** What the site refuses of these entries, before any of them goes online. */
export const findRefused = Effect.fnUntraced(function* (
  collection: Collection,
  going: readonly GoingOut[],
) {
  if (!going.length || !(yield* hasCheck(collection.name))) return [];
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const ids = going.map(({ id }) => id);
  const online = yield* readSaved(sql`
    SELECT ${sql.literal(columnsOf(collection, "e", true))}
    FROM ${sql(collection.table)} e WHERE ${isOneOf(sql, "e.id", ids)}`);
  const addresses = yield* chooseAddresses(collection, going);
  const slugs = slugsInPath(collection).map((name) => collection.fields.get(name)?.key ?? "");
  const next = going.flatMap(({ id, out, values }) => {
    const inEach = [...values].map(
      ([language, stored]) => [language, withSlugs(id, stored, language, addresses)] as const,
    );
    const languages = JSON.stringify(
      inEach.map(([language, stored]) => [
        language,
        ...slugs.map((key) => textOf(stored[key] ?? null) || id),
      ]),
    );
    return inEach.map(([language, stored]) => {
      const before = online.find((row) => row.id === id && row.language === language);
      const { columns, more } = divide(collection.fields.values(), stored);
      const row: SavedRow = {
        ...Object.fromEntries(columns),
        id,
        language,
        published_at: before?.published_at ?? now,
        more: more ?? "{}",
        seo: writeSeo(out.seo[language] ?? {}),
        languages,
      };
      return { id, language, before, row, written: [stored, out.seo[language] ?? {}] };
    });
  });
  const shown = { withPrivate: true, whole: true };
  const entries = yield* present(
    collection,
    next.map(({ row }) => row),
    shown,
  );
  const before = yield* present(collection, online, shown);
  const shownBefore = new Map(online.map((row, at) => [row, before[at] ?? null]));
  return yield* askSite(
    collection,
    next.map(({ id, language, written, before: was }, at): ToCheck => ({
      id,
      language,
      entry: entries[at] ?? {},
      before: (was && shownBefore.get(was)) ?? null,
      written,
    })),
  );
});

/** Refuses the first of these entries that the site doesn't want online. */
export const checkContent = Effect.fnUntraced(function* (
  collection: Collection,
  going: readonly GoingOut[],
) {
  const refused = yield* findRefused(collection, going);
  const [first] = refused;
  if (!first) return;
  return yield* yield* refusalOf(
    collection,
    refused.filter(({ id }) => id === first.id),
  );
});
