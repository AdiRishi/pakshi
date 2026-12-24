import { Database, Files } from "@pakshi/runtime";
import { readPage, valuesOf } from "@repo/collections";
import type {
  MediaAsset,
  MediaPage,
  MediaQuery,
  MediaSize,
  MediaUpdate,
  MediaUpdated,
  MediaUpload,
  MediaVariant,
  MediaView,
  PreviewImages,
} from "@repo/media-contract";
import { and, asc, eq, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { validateImages } from "./image.js";
import { assets } from "./tables.js";

type Row = typeof assets.$inferSelect;
type Size = "original" | MediaSize;

const pageSize = 25;
const previewByteLimit = 2 * 1024 * 1024;
const previewCount = 24;
const batchSize = 25;
const unfinishedLifetime = 24 * 60 * 60 * 1000;
const sizes = ["original", "small", "large"] as const satisfies readonly Size[];
const ready = eq(assets.status, "ready");

const objectKey = (id: string, size: Size) => `${id}/${size}`;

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
  const uses: ((image: SQLiteColumn) => SQL)[] = [];
  const isPublic = () => or(...uses.map((shown) => shown(assets.id))) ?? sql`0`;

  const upload = Effect.fnUntraced(function* (input: MediaUpload) {
    const { original, small, large } = yield* validateImages(input);
    const id = crypto.randomUUID();
    const variants: MediaVariant[] = [{ size: "small", ...small }];
    if (large) variants.push({ size: "large", ...large });
    const { type, width, height } = original;
    yield* run(
      db.insert(assets).values({
        id,
        status: "staging",
        name: input.original.name,
        type,
        width,
        height,
        bytes: input.original.size,
        variants,
        smallBytes: input.small.size,
        createdAt: yield* Clock.currentTimeMillis,
        folder: input.folder,
        alt: input.alt,
        archived: false,
        version: crypto.randomUUID(),
      }),
    );
    for (const size of sizes) {
      const file = input[size];
      if (file) yield* files.put(objectKey(id, size), yield* Effect.promise(() => file.bytes()));
    }
    const [row] = yield* run(
      db
        .update(assets)
        .set({ status: "ready" })
        .where(and(eq(assets.id, id), eq(assets.status, "staging")))
        .returning(),
    );
    return row ? asset(row) : yield* Effect.fail(new Error("The image upload expired."));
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

  const missing = (ids: readonly string[]) =>
    Effect.map(select(ids), (rows) => new Set(ids).difference(new Set(rows.map(({ id }) => id))));

  /** Opens a stored file, or answers 404 without saying why. */
  const serve = Effect.fnUntraced(function* (id: string, size: Size, condition?: SQL) {
    const [row] = yield* select([id], condition);
    const type =
      size === "original"
        ? row?.type
        : row?.variants.find((variant) => variant.size === size)?.type;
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
        "Cache-Control": "private, no-store",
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

  /** Claims each row before it deletes the files, so a slow upload cannot finish halfway. */
  const discardUnfinished = Effect.fnUntraced(function* () {
    const before = (yield* Clock.currentTimeMillis) - unfinishedLifetime;
    const oldest = db
      .select({ id: assets.id })
      .from(assets)
      .where(and(ne(assets.status, "ready"), lte(assets.createdAt, before)))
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
      const ids = claimed.map(({ id }) => id);
      yield* files.delete(ids.flatMap((id) => sizes.map((size) => objectKey(id, size))));
      yield* run(
        db.delete(assets).where(and(eq(assets.status, "discarding"), inArray(assets.id, ids))),
      );
      if (claimed.length < batchSize) return;
    }
  });

  return {
    upload,
    list,
    get,
    update,
    getMany,
    missing,
    preview,
    discardUnfinished,
    showWhile: (shown: (image: SQLiteColumn) => SQL) => void uses.push(shown),
    file: (id: string, size: Size) => serve(id, size),
    read: (id: string, size: MediaSize) => serve(id, size, isPublic()),
  };
});

/** Shared by this module's service and its handlers. Other modules cannot import it. */
export class Library extends Context.Service<Library, Effect.Success<typeof openLibrary>>()(
  "media/Library",
) {}
