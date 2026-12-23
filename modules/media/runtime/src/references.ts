import type { D1Database } from "@cloudflare/workers-types";

// Content can still withdraw a translation after a local reload disables Media.
export function mediaReferenceSchema(db: D1Database) {
  return [
    db.prepare(`CREATE TABLE IF NOT EXISTS content_media (
      asset TEXT NOT NULL, id TEXT NOT NULL, locale TEXT NOT NULL, PRIMARY KEY(id,locale,asset)
    ) STRICT`),
    db.prepare("CREATE INDEX IF NOT EXISTS content_media_asset ON content_media(asset)"),
  ];
}

export async function missingMediaFields(db: D1Database, assets: ReadonlyMap<string, string>) {
  if (!assets.size) return [];
  const missing = await db
    .prepare(`SELECT ref.key AS field FROM json_each(?) ref WHERE NOT EXISTS (
      SELECT 1 FROM media_assets m WHERE m.id=ref.value AND m.status='ready'
    )`)
    .bind(JSON.stringify(Object.fromEntries(assets)))
    .all<{ field: string }>();
  return missing.results.map(({ field }) => field);
}

interface Publication {
  id: string;
  locale: string;
  assets: Iterable<string>;
  guard: string;
  version: string;
}

/**
 * Include these statements in the batch that installs the new entry version.
 * The guard must be a trusted SQL predicate with one parameter for that version.
 */
export function replaceMediaReferences(
  db: D1Database,
  { id, locale, assets, guard, version }: Publication,
) {
  const remove = db
    .prepare(`DELETE FROM content_media WHERE id=? AND locale=? AND (${guard})`)
    .bind(id, locale, version);
  const ids = [...new Set(assets)];
  if (!ids.length) return [remove];
  return [
    remove,
    db
      .prepare(`INSERT INTO content_media(asset,id,locale)
        SELECT value,?,? FROM json_each(?) WHERE ${guard}`)
      .bind(id, locale, JSON.stringify(ids), version),
  ];
}
