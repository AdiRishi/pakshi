import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { open, watch, type Collections } from "../site.ts";

const text = { type: "text" } as const;
const collections = {
  walks: {
    fields: {
      title: { ...text, localized: true },
      slug: { ...text, unique: true },
      path: { ...text, unique: true, localized: true },
      code: text,
      startsAt: { type: "datetime" },
    },
    indexes: [["code"], ["startsAt"]],
  },
} as const satisfies Collections;
const total = 50_000;

/** Publishes many English walks, and every second one in French too. */
async function seed() {
  await open(collections);
  const { DB: db } = env;
  const copies = `WITH RECURSIVE copy(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM copy WHERE n < ${total})`;
  const live = (locale: string, every: number) =>
    db.prepare(`${copies} INSERT INTO content_live_walks
      (title, slug, path, code, starts_at, _revision, _entry, _locale, _withdrawn)
      SELECT 'Walk ' || n, 's' || n, '${locale}' || n, 'c' || n,
        strftime('%Y-%m-%dT%H:%M:00.000Z', 1800000000 + n * 60, 'unixepoch'),
        '${locale}' || n, 'e' || n, '${locale}', 0 FROM copy WHERE n % ${every} = 0`);
  const revisions = (locale: string, every: number) =>
    db.prepare(`${copies} INSERT INTO content_revisions
      (id, entry_id, locale, action, actor, data, created_at)
      SELECT '${locale}' || n, 'e' || n, '${locale}', 'publish', 'site', '{}', n
      FROM copy WHERE n % ${every} = 0`);
  await db.batch([
    db.prepare(`${copies} INSERT INTO content_entries
      SELECT 'e' || n, 'walks', '{}', 'v' || n, n, NULL FROM copy`),
    revisions("en", 1),
    revisions("fr", 2),
    live("en", 1),
    live("fr", 2),
  ]);
}

const french = { locale: "fr", fallback: true } as const;
const reads = [
  { read: "a shared unique slug", query: { where: { slug: "s400" } }, found: 1 },
  { read: "a translated unique slug", query: { where: { path: "en400" } }, found: 1 },
  { read: "an indexed field", query: { where: { code: "c400" } }, found: 1 },
  { read: "a slug with fallback", query: { ...french, where: { slug: "s401" } }, found: 1 },
  {
    read: "a translated slug with fallback",
    query: { ...french, where: { path: "en401" } },
    found: 1,
  },
  { read: "a list", query: {}, found: 25 },
  { read: "a list with fallback", query: french, found: 25 },
  { read: "an ordered list", query: { orderBy: { startsAt: "asc" } }, found: 25 },
  {
    read: "an ordered list with fallback",
    query: { ...french, orderBy: { startsAt: "asc" } },
    found: 25,
  },
] as const;

it("reads a few rows for each kind of query and for its next page, however many entries there are", async () => {
  await seed();
  let rows = 0;
  const site = await open(collections, { db: watch((_, read) => (rows += read)) });
  const found: Record<string, number> = {};
  const slow: string[] = [];
  for (const { read, query } of reads) {
    rows = 0;
    const page = await site.list("walks", query);
    if (rows >= 400) slow.push(`${read}: ${rows}`);
    found[read] = page.items.length;
    if (!page.nextCursor) continue;
    rows = 0;
    const next = await site.list("walks", { ...query, cursor: page.nextCursor });
    if (rows >= 400) slow.push(`${read}, next page: ${rows}`);
    expect(new Set([...page.items, ...next.items].map(({ id }) => id)).size).toBe(50);
  }
  expect(slow).toEqual([]);
  expect(found).toEqual(Object.fromEntries(reads.map(({ read, found }) => [read, found])));
});
