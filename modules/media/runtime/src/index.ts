import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import {
  MediaId,
  MediaIds,
  MediaQuery,
  MediaSize,
  MediaUpdate,
  MediaUpload,
  MediaVariant,
  type MediaAsset,
  type MediaPage,
  type MediaView,
} from "@repo/media-contract";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { InvalidMedia, validateImages } from "./image.js";

export { InvalidMedia } from "./image.js";

const ready = "status='ready'";
const published = `${ready} AND EXISTS (
  SELECT 1 FROM content_media WHERE asset=media_assets.id
)`;
const pageSize = 25;
const previewByteLimit = 2 * 1024 * 1024;
const previewCount = 24;
const stagingLifetime = 24 * 60 * 60 * 1000;
const variants = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(MediaVariant)));
const parseCursor = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ id: MediaId, scope: Schema.NonEmptyString })),
);
const validUpload = Schema.is(MediaUpload);
const validUpdate = Schema.is(MediaUpdate);
const validQuery = Schema.is(MediaQuery);
const validIds = Schema.is(MediaIds);
const validId = Schema.is(MediaId);
const validSize = Schema.is(MediaSize);

type ViewRow = Omit<MediaView, "variants"> & { variants: string; smallBytes: number };
type Row = ViewRow & Omit<MediaAsset, keyof MediaView | "archived"> & { archived: number };

const columns =
  "id,name,type,width,height,bytes,folder,alt,archived,created_at AS createdAt,version,variants,small_bytes AS smallBytes";

function view({ id, width, height, alt, variants: sizes }: ViewRow): MediaView {
  return { id, width, height, alt, variants: variants(sizes) };
}

function asset(row: Row): MediaAsset {
  const { name, type, bytes, folder, archived, createdAt, version } = row;
  return {
    ...view(row),
    name,
    type,
    bytes,
    folder,
    archived: Boolean(archived),
    createdAt,
    version,
  };
}

function objectKey(id: string, size: "original" | MediaSize) {
  return "media/" + id + "/" + size;
}

function missing() {
  return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
}

export function makeMedia(db: D1Database, bucket: R2Bucket) {
  async function initialize() {
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('staging','ready','discarding')),
        name TEXT NOT NULL, type TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
        bytes INTEGER NOT NULL, variants TEXT NOT NULL, small_bytes INTEGER NOT NULL, created_at INTEGER NOT NULL,
        folder TEXT NOT NULL, alt TEXT NOT NULL, archived INTEGER NOT NULL, version TEXT NOT NULL
      ) STRICT`),
      db.prepare(
        "CREATE INDEX IF NOT EXISTS media_index ON media_assets(status, archived, created_at DESC, id DESC)",
      ),
      db.prepare(
        "CREATE INDEX IF NOT EXISTS media_folder ON media_assets(status, archived, folder, created_at DESC, id DESC)",
      ),
      db.prepare(
        "CREATE INDEX IF NOT EXISTS media_abandoned ON media_assets(created_at) WHERE status<>'ready'",
      ),
      db.prepare(`CREATE TABLE IF NOT EXISTS content_media (
        asset TEXT NOT NULL, id TEXT NOT NULL, locale TEXT NOT NULL, PRIMARY KEY(id,locale,asset)
      ) STRICT`),
      db.prepare("CREATE INDEX IF NOT EXISTS content_media_asset ON content_media(asset)"),
    ]);
  }

  async function upload(input: MediaUpload): Promise<MediaAsset> {
    if (!validUpload(input)) throw new InvalidMedia("Invalid image upload");
    const { original, small, large } = await validateImages(input);
    const id = crypto.randomUUID();
    const version = crypto.randomUUID();
    const sizes: MediaVariant[] = [{ size: "small", ...small }];
    if (large) sizes.push({ size: "large", ...large });
    await db
      .prepare(`INSERT INTO media_assets
      (id,status,name,type,width,height,bytes,variants,small_bytes,created_at,folder,alt,archived,version)
      VALUES (?,'staging',?,?,?,?,?,?,?,?,?,?,0,?)`)
      .bind(
        id,
        input.original.name,
        original.type,
        original.width,
        original.height,
        input.original.size,
        JSON.stringify(sizes),
        input.small.size,
        Date.now(),
        input.folder,
        input.alt,
        version,
      )
      .run();
    await bucket.put(objectKey(id, "original"), input.original);
    await bucket.put(objectKey(id, "small"), input.small);
    if (input.large) await bucket.put(objectKey(id, "large"), input.large);
    const row = await db
      .prepare(`UPDATE media_assets SET status='ready'
      WHERE id=? AND status='staging' RETURNING ${columns}`)
      .bind(id)
      .first<Row>();
    if (!row) throw new Error("The image upload expired.");
    return asset(row);
  }

  async function list(query: MediaQuery = {}): Promise<MediaPage> {
    if (!validQuery(query)) throw new InvalidMedia("Invalid media query");
    const { q, folder, archived = false, cursor } = query;
    const search = q?.trim() ?? "";
    const params: (string | number)[] = [Number(archived)];
    let sql = `SELECT ${columns} FROM media_assets WHERE ${ready} AND archived=?`;
    if (folder !== undefined) {
      sql += " AND folder=?";
      params.push(folder);
    }
    if (search) {
      sql += " AND (instr(lower(name),lower(?)) OR instr(lower(alt),lower(?)))";
      params.push(search, search);
    }
    const scope = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(params))),
    ).toHex();
    if (cursor) {
      const after = parseCursor(cursor);
      if (Option.isNone(after) || after.value.scope !== scope)
        throw new InvalidMedia("Invalid media cursor");
      sql += " AND (created_at,id) < (SELECT created_at,id FROM media_assets WHERE id=?)";
      params.push(after.value.id);
    }
    const rows = await db
      .prepare(sql + " ORDER BY created_at DESC,id DESC LIMIT ?")
      .bind(...params, pageSize + 1)
      .all<Row>();
    const folders = await db
      .prepare(
        `SELECT DISTINCT folder FROM media_assets WHERE ${ready} AND folder<>'' ORDER BY folder`,
      )
      .all<{ folder: string }>();
    const last = rows.results[pageSize - 1];
    return {
      items: rows.results.slice(0, pageSize).map(asset),
      nextCursor:
        rows.results.length > pageSize && last ? JSON.stringify({ id: last.id, scope }) : null,
      folders: folders.results.map(({ folder }) => folder),
    };
  }

  async function get(id: string): Promise<MediaAsset | null> {
    const row = await db
      .prepare(`SELECT ${columns} FROM media_assets WHERE ${ready} AND id=?`)
      .bind(id)
      .first<Row>();
    return row && asset(row);
  }

  async function update(id: string, input: MediaUpdate): Promise<MediaAsset | null> {
    if (!validUpdate(input)) throw new InvalidMedia("Invalid media update");
    const row = await db
      .prepare(`UPDATE media_assets SET alt=?,folder=?,archived=?,version=?
      WHERE ${ready} AND id=? AND version=? RETURNING ${columns}`)
      .bind(input.alt, input.folder, Number(input.archived), crypto.randomUUID(), id, input.version)
      .first<Row>();
    return row && asset(row);
  }

  async function selection(ids: readonly string[], visibility: "staff" | "public") {
    const condition = visibility === "public" ? published : ready;
    const rows = await db
      .prepare(`SELECT id,width,height,alt,variants,small_bytes AS smallBytes FROM media_assets
        JOIN (SELECT key AS position,value AS requested FROM json_each(?)) ON id=requested
        WHERE ${condition} ORDER BY position`)
      .bind(JSON.stringify([...new Set(ids)]))
      .all<ViewRow>();
    return rows.results;
  }

  async function getMany(ids: readonly string[]): Promise<readonly MediaView[]> {
    if (!validIds(ids)) throw new InvalidMedia("Invalid media identifiers");
    if (!ids.length) return [];
    return (await selection(ids, "public")).map(view);
  }

  async function serve(id: string, size: "original" | MediaSize, visibility: "staff" | "public") {
    if (!validId(id)) return missing();
    if (size === "original" ? visibility !== "staff" : !validSize(size)) return missing();
    const condition = visibility === "public" ? published : ready;
    const row = await db
      .prepare(`SELECT name,type,variants FROM media_assets WHERE ${condition} AND id=?`)
      .bind(id)
      .first<Pick<Row, "name" | "type" | "variants">>();
    if (!row) return missing();
    const original = size === "original";
    const type = original
      ? row.type
      : variants(row.variants).find((item) => item.size === size)?.type;
    if (!type) return missing();
    const file = await bucket.get(objectKey(id, size));
    if (!file) return missing();
    return new Response(file.body, {
      headers: {
        "Content-Type": type,
        "Content-Length": String(file.size),
        "Content-Disposition": original
          ? "attachment; filename*=UTF-8''" + encodeURIComponent(row.name).replaceAll("'", "%27")
          : "inline",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  }

  async function preview(ids: readonly string[]) {
    const images: Record<string, { src: string; alt: string }> = {};
    if (!ids.length) return images;
    const rows = await selection(ids.slice(0, previewCount), "staff");
    let remaining = previewByteLimit;
    for (const row of rows) {
      const small = variants(row.variants).find((variant) => variant.size === "small");
      if (!small) continue;
      const prefix = "data:" + small.type + ";base64,";
      if (row.smallBytes > remaining) continue;
      const file = await bucket.get(objectKey(row.id, "small"));
      if (!file) continue;
      const url = prefix + new Uint8Array(await file.arrayBuffer()).toBase64();
      images[row.id] = { src: url, alt: row.alt };
      remaining -= row.smallBytes;
    }
    return images;
  }

  async function drain() {
    // Claim before touching R2 so a concurrent finalisation cannot expose a partial upload.
    const abandoned = await db
      .prepare(`UPDATE media_assets SET status='discarding'
      WHERE id IN (SELECT id FROM media_assets WHERE status<>'ready' AND created_at<=?
        ORDER BY created_at LIMIT 25) RETURNING id`)
      .bind(Date.now() - stagingLifetime)
      .all<{ id: string }>();
    if (!abandoned.results.length) return;
    const ids = abandoned.results.map(({ id }) => id);
    await bucket.delete(
      ids.flatMap((id) => [
        objectKey(id, "original"),
        objectKey(id, "small"),
        objectKey(id, "large"),
      ]),
    );
    await db
      .prepare(`DELETE FROM media_assets WHERE status='discarding'
      AND id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(ids))
      .run();
  }

  return {
    initialize,
    upload,
    list,
    get,
    update,
    getMany,
    preview,
    drain,
    file: (id: string, size: "original" | MediaSize) => serve(id, size, "staff"),
    read: (id: string, size: MediaSize) => serve(id, size, "public"),
  };
}
