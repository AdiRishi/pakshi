import type { ImageUses, WantedImage } from "@pakshi/media-service";
import { Database, Files, Images } from "@pakshi/runtime";
import { readPage, valuesOf } from "@repo/collections";
import type {
  MediaAsset,
  MediaDelete,
  MediaDeleted,
  MediaPage,
  MediaQuery,
  MediaSize,
  MediaUpdate,
  MediaUpdated,
  MediaUpload,
  MediaUploaded,
  MediaVariant,
  MediaView,
  PreviewImages,
} from "@repo/media-contract";
import { and, asc, eq, inArray, lte, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { prepareImage } from "./image.js";
import { assets } from "./tables.js";

type Row = typeof assets.$inferSelect;
type Size = "original" | MediaSize;

const pageSize = 25;
const mostNamed = 10;
const previewByteLimit = 2 * 1024 * 1024;
const previewCount = 24;
const batchSize = 25;
const unfinishedLifetime = 24 * 60 * 60 * 1000;
const sizes = ["original", "small", "large"] as const satisfies readonly Size[];
const ready = eq(assets.status, "ready");

const objectKey = (id: string, size: Size) => `${id}/${size}`;

const endings = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
} as const;

/**
 * Some systems allow names that a download cannot have, such as ones with line breaks. A photo
 * called `invoice.zip` would open as an archive, so the name ends in what the file is.
 */
function fileName(name: string, type: keyof typeof endings) {
  const cleaned = name
    .replaceAll(/[/\\\p{Cc}]+/gu, " ")
    .trim()
    .slice(-250)
    .trim();
  const base = /^\.{0,2}$/u.test(cleaned) ? "image" : cleaned;
  const [ending] = endings[type];
  return endings[type].some((known) => base.toLowerCase().endsWith(known)) ? base : base + ending;
}

function view({ id, width, height, alt, variants }: Row): MediaView {
  return { id, width, height, alt, variants };
}

function asset(row: Row): MediaAsset {
  const { name, type, bytes, folder, archived, createdAt, version } = row;
  return { ...view(row), name, type, bytes, folder, archived, createdAt, version };
}

/** Everything the module does with images, for its own handlers and its service. */
export const openLibrary = Effect.gen(function* () {
  const database = yield* Database;
  const { db, run } = database;
  const files = yield* Files;
  const images = yield* Images;
  const modules: ImageUses[] = [];
  const isPublic = () => or(...modules.map((uses) => uses.public?.(assets.id))) ?? sql`0`;
  const isNeeded = () => or(isPublic(), ...modules.map(({ needed }) => needed(assets.id)));

  const upload = Effect.fnUntraced(function* ({
    original: file,
    folder,
    alt,
  }: MediaUpload): Effect.fn.Return<MediaUploaded, Error> {
    const prepared = yield* prepareImage(images, file).pipe(
      Effect.catchTag("Refused", ({ reason }) => Effect.succeed({ reason })),
    );
    if ("reason" in prepared) return { status: "refused", reason: prepared.reason };
    const { bytes, original, copies } = prepared;
    const id = crypto.randomUUID();
    const { type, width, height } = original;
    yield* run(
      db.insert(assets).values({
        id,
        status: "staging",
        name: fileName(file.name, type),
        type,
        width,
        height,
        bytes: file.size,
        variants: copies.map((copy): MediaVariant => ({
          size: copy.size,
          width: copy.width,
          height: copy.height,
          type: "image/webp",
        })),
        smallBytes: copies.find(({ size }) => size === "small")?.bytes.byteLength ?? 0,
        createdAt: yield* Clock.currentTimeMillis,
        folder,
        alt,
        archived: false,
        version: crypto.randomUUID(),
      }),
    );
    yield* files.put(objectKey(id, "original"), bytes);
    for (const copy of copies) yield* files.put(objectKey(id, copy.size), copy.bytes);
    const [row] = yield* run(
      db
        .update(assets)
        .set({ status: "ready" })
        .where(and(eq(assets.id, id), eq(assets.status, "staging")))
        .returning(),
    );
    if (!row) return yield* Effect.fail(new Error("The image upload expired."));
    return { status: "saved", image: asset(row) };
  });

  const list = Effect.fnUntraced(function* ({
    q = "",
    folder,
    archived = false,
    cursor,
  }: MediaQuery) {
    const search = q.trim();
    const order = [
      { name: "createdAt", column: assets.createdAt, direction: "desc" },
      { name: "id", column: assets.id, direction: "desc" },
    ] as const;
    const found = (text: SQLiteColumn) => sql`instr(lower(${text}), lower(${search}))`;
    const { rows, nextCursor } = yield* readPage(
      database,
      { order, query: [archived, folder ?? null, search], cursor, limit: pageSize },
      (part) =>
        db
          .select()
          .from(assets)
          .where(
            and(
              ready,
              eq(assets.archived, archived),
              folder === undefined ? undefined : eq(assets.folder, folder),
              search ? or(found(assets.name), found(assets.alt)) : undefined,
              part.where,
            ),
          )
          .orderBy(...part.orderBy)
          .limit(part.limit),
    );
    const folders = yield* run(
      db
        .selectDistinct({ folder: assets.folder })
        .from(assets)
        .where(and(ready, ne(assets.folder, "")))
        .orderBy(asc(assets.folder)),
    );
    return {
      items: rows.map(asset),
      nextCursor,
      folders: folders.map((row) => row.folder),
    } satisfies MediaPage;
  });

  const get = Effect.fnUntraced(function* (id: string) {
    const [row] = yield* run(
      db
        .select()
        .from(assets)
        .where(and(ready, eq(assets.id, id))),
    );
    return row ? asset(row) : null;
  });

  const update = Effect.fnUntraced(function* ({
    id,
    version,
    alt,
    folder,
    archived,
  }: MediaUpdate): Effect.fn.Return<MediaUpdated, Error> {
    const [row] = yield* run(
      db
        .update(assets)
        .set({ alt, folder, archived, version: crypto.randomUUID() })
        .where(and(ready, eq(assets.id, id), eq(assets.version, version)))
        .returning(),
    );
    return row ? { status: "saved", image: asset(row) } : { status: "conflict" };
  });

  /** Keeps the order the caller asked for. */
  const select = Effect.fnUntraced(function* (ids: readonly string[], condition?: SQL) {
    if (!ids.length) return [];
    const rows = yield* run(
      db
        .select()
        .from(assets)
        .where(and(ready, sql`${assets.id} IN ${valuesOf(ids)}`, condition)),
    );
    const found = new Map(rows.map((row) => [row.id, row]));
    return [...new Set(ids)].flatMap((id) => found.get(id) ?? []);
  });

  const getMany = (ids: readonly string[]) =>
    Effect.map(select(ids, isPublic()), (rows) => rows.map(view));

  const missing = Effect.fnUntraced(function* (wanted: readonly WantedImage[]) {
    const ids = wanted.map(({ id }) => id);
    const found = new Set((yield* select(ids)).map(({ id }) => id));
    return new Set(ids).difference(found);
  });

  const present = (wanted: readonly WantedImage[]) =>
    notExists(
      db
        .select({ found: sql`1` })
        .from(sql`json_each(${JSON.stringify(wanted.map(({ id }) => id))}) AS wanted`)
        .where(sql`wanted.value NOT IN ${db.select({ id: assets.id }).from(assets).where(ready)}`),
    );

  /**
   * Opens a stored file, or answers 404 without saying why. The files never change, so a browser
   * keeps its copy. It asks each time whether it may still show it, and that answer needs no file.
   */
  const serve = Effect.fnUntraced(function* (
    { headers }: Request,
    id: string,
    size: Size,
    condition?: SQL,
  ) {
    const [row] = yield* select([id], condition);
    const type =
      size === "original"
        ? row?.type
        : row?.variants.find((variant) => variant.size === size)?.type;
    const cached = { ETag: `"${id}-${size}"`, "Cache-Control": "private, no-cache" };
    if (row && type && headers.get("If-None-Match")?.includes(cached.ETag))
      return new Response(null, { status: 304, headers: cached });
    const file = row && type ? yield* files.get(objectKey(id, size)) : null;
    if (!row || !type || !file)
      return new Response(null, {
        status: 404,
        headers: { "Cache-Control": "private, no-store" },
      });
    return new Response(file.body, {
      headers: {
        "Content-Type": type,
        "Content-Length": String(file.size),
        "Content-Disposition":
          size === "original"
            ? "attachment; filename*=UTF-8''" + encodeURIComponent(row.name).replaceAll("'", "%27")
            : "inline",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "X-Content-Type-Options": "nosniff",
        ...cached,
      },
    });
  });

  const preview = Effect.fnUntraced(function* (ids: readonly string[]) {
    const images: Record<string, PreviewImages[string]> = {};
    let remaining = previewByteLimit;
    for (const { id, alt, variants, smallBytes } of yield* select(ids.slice(0, previewCount))) {
      const small = variants.find(({ size }) => size === "small");
      if (!small || smallBytes > remaining) continue;
      const file = yield* files.get(objectKey(id, "small"));
      if (!file) continue;
      const bytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()));
      images[id] = { src: `data:${small.type};base64,${bytes.toBase64()}`, alt };
      remaining -= smallBytes;
    }
    return images;
  });

  /** Deletes the files of rows that were claimed. If that fails, the hourly schedule goes on. */
  const discard = Effect.fnUntraced(function* (claimed: readonly { readonly id: string }[]) {
    const ids = claimed.map(({ id }) => id);
    yield* files.delete(ids.flatMap((id) => sizes.map((size) => objectKey(id, size))));
    yield* run(
      db.delete(assets).where(and(eq(assets.status, "discarding"), inArray(assets.id, ids))),
    );
  });

  /** Checks in the same statement that nothing needs the image, so no page can lose it. */
  const remove = Effect.fnUntraced(function* ({
    id,
    version,
  }: MediaDelete): Effect.fn.Return<MediaDeleted, Error> {
    const claimed = yield* run(
      db
        .update(assets)
        .set({ status: "discarding" })
        .where(and(ready, eq(assets.id, id), eq(assets.version, version), sql`NOT (${isNeeded()})`))
        .returning({ id: assets.id }),
    );
    if (claimed.length) {
      yield* discard(claimed);
      return { status: "deleted" };
    }
    const image = yield* get(id);
    if (!image) return { status: "missing" };
    if (image.version !== version) return { status: "conflict" };
    const places = yield* Effect.forEach(modules, ({ find }) => find(id));
    return { status: "used", by: places.flat().slice(0, mostNamed) };
  });

  /** Claims each row before it deletes the files, so a slow upload cannot finish halfway. */
  const discardUnfinished = Effect.fnUntraced(function* () {
    const before = (yield* Clock.currentTimeMillis) - unfinishedLifetime;
    const oldest = db
      .select({ id: assets.id })
      .from(assets)
      .where(
        and(
          ne(assets.status, "ready"),
          or(eq(assets.status, "discarding"), lte(assets.createdAt, before)),
        ),
      )
      .orderBy(assets.createdAt)
      .limit(batchSize);
    for (;;) {
      const claimed = yield* run(
        db
          .update(assets)
          .set({ status: "discarding" })
          .where(inArray(assets.id, oldest))
          .returning({ id: assets.id }),
      );
      if (!claimed.length) return;
      yield* discard(claimed);
      if (claimed.length < batchSize) return;
    }
  });

  return {
    upload,
    list,
    get,
    update,
    remove,
    getMany,
    missing,
    present,
    preview,
    discardUnfinished,
    uses: (uses: ImageUses) => void modules.push(uses),
    file: (request: Request, id: string, size: Size) => serve(request, id, size),
    read: (request: Request, id: string, size: MediaSize) => serve(request, id, size, isPublic()),
  };
});

/** Shared by this module's service and its handlers. Other modules cannot import it. */
export class Library extends Context.Service<Library, Effect.Success<typeof openLibrary>>()(
  "media/Library",
) {}
