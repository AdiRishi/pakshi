import { Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { pathOf, type PublishedIn } from "../reading/pages.ts";
import { addressesOf, parseAddresses } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";

/** Search engines take 50,000 in a file, and the site's object answers this many quickly. */
const mostInFile = 5000;

/** One page in one language. */
export interface SitePage {
  readonly path: string;
  /** When staff last published it. */
  readonly changedAt: number | null;
  readonly languages: readonly { readonly language: string; readonly path: string }[];
}

/** Rows of a language that the site doesn't have any more stay in the table. */
const inLanguages = "language IN (SELECT value FROM json_each(?))";

/** How many published pages each collection with a `path` has. */
const countPages = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const languages = JSON.stringify((yield* Call).release.definition.languages);
  const all = yield* (yield* Collections).all;
  const collections = [...all.values()].filter(({ definition }) => definition.path !== undefined);
  const counts = yield* batch(
    collections.map(({ table }) =>
      sql.unsafe<{ rows: number }>(
        `SELECT count(*) AS rows FROM ${identifier(table)} WHERE ${inLanguages}`,
        [languages],
      ),
    ),
  );
  return collections.map((collection, index) => ({
    collection,
    rows: counts[index]?.[0]?.rows ?? 0,
  }));
});

export const countFiles = Effect.map(countPages, (counted) =>
  Math.ceil(counted.reduce((total, { rows }) => total + rows, 0) / mostInFile),
);

const readPages = Effect.fnUntraced(function* (
  collection: Collection,
  { limit, offset }: { readonly limit: number; readonly offset: number },
) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const rows = yield* sql.unsafe<{
    language: string;
    changed_at: number | null;
    addresses: string;
  }>(
    `SELECT e.language, ${addressesOf(collection, "e")} AS addresses,
        (SELECT max(published_at) FROM pakshi_versions v
          WHERE v.collection = ? AND v.entry = e.id) AS changed_at
      FROM ${identifier(collection.table)} e WHERE e.${inLanguages}
      ORDER BY e.id, e.language LIMIT ? OFFSET ?`,
    [collection.name, JSON.stringify(languages), limit, offset],
  );
  return rows.map(({ language, changed_at, addresses }): SitePage => {
    const all = parseAddresses(addresses).filter(([one]) => languages.includes(one));
    const address: PublishedIn = all.find(([one]) => one === language) ?? [language];
    return {
      path: pathOf(collection, address),
      changedAt: changed_at,
      languages: all.map((other) => ({ language: other[0], path: pathOf(collection, other) })),
    };
  });
});

/** The pages of one file. The first is 1, and the collections follow each other. */
export const pagesInFile = Effect.fnUntraced(function* (file: number) {
  const start = (file - 1) * mostInFile;
  let before = 0;
  const parts = [];
  for (const { collection, rows } of yield* countPages) {
    const offset = Math.max(0, start - before);
    const limit = Math.min(rows, start + mostInFile - before) - offset;
    if (limit > 0) parts.push({ collection, offset, limit });
    before += rows;
  }
  const pages = yield* Effect.forEach(parts, (part) => readPages(part.collection, part));
  return pages.flat();
});
