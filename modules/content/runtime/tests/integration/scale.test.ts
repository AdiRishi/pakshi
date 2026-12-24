import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { open, publishNew, watch, type Collections } from "../site.ts";

const text = { type: "text" } as const;
const collections = {
  leaders: { fields: { title: text } },
  walks: {
    fields: {
      leader: { type: "reference", collection: "leaders" },
      status: text,
      // Its index must not take the place of the one for every list.
      language: text,
      season: text,
      title: { ...text, localized: true },
      slug: { ...text, unique: true },
      path: { ...text, unique: true, localized: true },
      startsAt: { type: "datetime" },
    },
    indexes: [["startsAt"], ["status"], ["language"], ["season", "startsAt"]],
  },
} as const satisfies Collections;
const total = 50_000;

/** Publishes many English walks, and every second one in French too. */
async function seed() {
  const leader = await publishNew(await open(collections), "leaders", { title: "Ada" });
  const { DB: db } = env;
  const copies = `WITH RECURSIVE copy(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM copy WHERE n < ${total})`;
  const live = (locale: string, every: number) =>
    db.prepare(`${copies} INSERT INTO content_live_walks
      (leader_id, status, title, slug, path, starts_at, _revision, _entry, _locale, _withdrawn)
      SELECT '${leader.id}', 'open', 'Walk ' || n, 's' || n, '${locale}' || n,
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
    live("en", 1),
    revisions("fr", 2),
    live("fr", 2),
  ]);
  return leader.id;
}

const french = { locale: "fr", fallback: true } as const;

it("reads a few rows for each kind of query, however many entries there are", async () => {
  const leader = await seed();
  let rows = 0;
  const site = await open(collections, { db: watch((_, read) => (rows += read)) });
  const slow: string[] = [];
  for (const [query, found] of [
    [{ ...french, where: { slug: "s401" } }, 1],
    [{ ...french, where: { path: "en401" } }, 1],
    [{ ...french, where: { status: "open" } }, 25],
    [{ ...french, where: { leader } }, 25],
    [{ ...french, where: { id: { in: ["e8", "e400"] }, season: null } }, 2],
    [{ ...french, orderBy: { startsAt: "asc" } }, 25],
    [{}, 25],
  ] as const) {
    rows = 0;
    const page = await site.list("walks", query);
    expect(page.items).toHaveLength(found);
    if (page.nextCursor) await site.list("walks", { ...query, cursor: page.nextCursor });
    if (rows >= 800) slow.push(`${JSON.stringify(query)}: ${rows}`);
  }
  expect(slow).toEqual([]);
});
