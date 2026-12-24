import type { MediaUses, WantedFile } from "@pakshi/media-service";
import { Caller, Database, Files } from "@pakshi/runtime";
import { readPage, valuesOf } from "@repo/collections";
import { acceptsType } from "@repo/fields";
import type {
  MediaAsset,
  MediaDelete,
  MediaDeleted,
  MediaPage,
  MediaQuery,
  MediaSize,
  MediaUpdate,
  MediaUpdated,
  MediaView,
  PreviewImages,
} from "@repo/media-contract";
import { and, asc, eq, inArray, isNull, lte, ne, exists, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { assets } from "./tables.js";

type Row = typeof assets.$inferSelect;
export type Size = "original" | MediaSize;

const pageSize = 25;
const mostNamed = 10;
const previewByteLimit = 2 * 1024 * 1024;
const previewCount = 24;
const batchSize = 25;
const unfinishedLifetime = 24 * 60 * 60 * 1000;
const sizes = ["original", "small", "large"] as const satisfies readonly Size[];
const ready = eq(assets.status, "ready");

export const objectKey = (id: string, size: Size) => `${id}/${size}`;

/** Browsers show these themselves, and none of them can run code on the site's address. */
const isShown = (type: string) => /^(?:audio|video)\/|^application\/pdf$|^text\/plain$/u.test(type);

function view({ id, name, type, bytes, width, height, alt, variants }: Row): MediaView {
  return {
    id,
    name,
    type,
    bytes,
    ...(width !== null && height !== null && { width, height }),
    alt,
    variants,
  };
}

export function asset(row: Row): MediaAsset {
  const { folder, archived, createdAt, version } = row;
  return { ...view(row), private: row.private, folder, archived, createdAt, version };
}

/** Matches types as HTML does, such as `audio/*`. */
const accepts = (types: readonly string[]) =>
  or(...types.map((type) => sql`${assets.type} GLOB ${type}`));

/** Staff see private files only with their own permission. A caller without staff is the site. */
export const seesPrivate = Effect.map(
  Caller,
  ({ staff }) => !staff || staff.owner || staff.permissions.includes("media.private"),
);
const visible = Effect.map(seesPrivate, (all) => (all ? undefined : eq(assets.private, false)));

/** Reads `bytes=0-99`, `bytes=100-` or `bytes=-100`. Any other header asks for the whole file. */
function partOf(header: string | null, size: number) {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/u.exec(header ?? "") ?? [];
  if (from === undefined || to === undefined || !(from || to)) return undefined;
  const offset = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(size, Number(to) + 1) : size;
  return { offset, length: end - offset };
}

/** Everything the module does with images, for its own handlers and its service. */
export const openLibrary = Effect.gen(function* () {
  const database = yield* Database;
  const { db, run } = database;
  const files = yield* Files;
  const modules: MediaUses[] = [];
  const isPublic = () =>
    and(
      eq(assets.private, false),
      or(...modules.map((uses) => uses.public?.(assets.id))) ?? sql`0`,
    );
  const isNeeded = () => or(isPublic(), ...modules.map(({ needed }) => needed(assets.id)));

  const list = Effect.fnUntraced(function* ({
    q = "",
    folder,
    archived = false,
    accept,
    private: isPrivate,
    cursor,
  }: MediaQuery) {
    const seen = yield* visible;
    const search = q.trim();
    const order = [
      { name: "createdAt", column: assets.createdAt, direction: "desc" },
      { name: "id", column: assets.id, direction: "desc" },
    ] as const;
    const found = (text: SQLiteColumn) => sql`instr(lower(${text}), lower(${search}))`;
    const { rows, nextCursor } = yield* readPage(
      database,
      {
        order,
        query: [archived, folder ?? null, search, accept ?? null, isPrivate ?? null],
        cursor,
        limit: pageSize,
      },
      (part) =>
        db
          .select()
          .from(assets)
          .where(
            and(
              ready,
              eq(assets.archived, archived),
              folder === undefined ? undefined : eq(assets.folder, folder),
              accept && accepts(accept),
              isPrivate === undefined ? undefined : eq(assets.private, isPrivate),
              seen,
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
        .where(and(ready, seen, ne(assets.folder, "")))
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
        .where(and(ready, eq(assets.id, id), yield* visible)),
    );
    return row ? asset(row) : null;
  });

  const update = Effect.fnUntraced(function* ({
    id,
    version,
    alt,
    folder,
    archived,
  }: MediaUpdate): Effect.fn.Return<MediaUpdated, Error, Caller> {
    const [row] = yield* run(
      db
        .update(assets)
        .set({ alt, folder, archived, version: crypto.randomUUID() })
        .where(and(ready, eq(assets.id, id), eq(assets.version, version), yield* visible))
        .returning(),
    );
    return row ? { status: "saved", file: asset(row) } : { status: "conflict" };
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

  /** Each file has to exist, have a type that its field takes, and be private if the field is. */
  const present = (wanted: readonly WantedFile[]) =>
    and(
      ...wanted.map(({ id, accept, private: isPrivate = false }) =>
        exists(
          db
            .select({ found: sql`1` })
            .from(assets)
            .where(
              and(
                ready,
                eq(assets.id, id),
                accept && accepts(accept),
                eq(assets.private, isPrivate),
              ),
            ),
        ),
      ),
    ) ?? sql`1`;

  const missing = Effect.fnUntraced(function* (wanted: readonly WantedFile[]) {
    const known = new Map((yield* select(wanted.map(({ id }) => id))).map((row) => [row.id, row]));
    const suits = ({ id, accept, private: isPrivate = false }: WantedFile) => {
      const row = known.get(id);
      return (
        row !== undefined && row.private === isPrivate && (!accept || acceptsType(accept, row.type))
      );
    };
    return new Set(wanted.filter((file) => !suits(file)).map(({ id }) => id));
  });

  /**
   * Opens a stored file, or answers 404 without saying why. The files never change, so a browser
   * keeps its copy. It asks each time whether it may still show it, and that answer needs no file.
   */
  const serve = Effect.fnUntraced(function* (
    request: Request,
    id: string,
    size: Size,
    which?: SQL,
  ) {
    const { headers } = request;
    const [row] = yield* select([id], which);
    const original = size === "original";
    const type = original ? row?.type : row?.variants.find((copy) => copy.size === size)?.type;
    const cached = { ETag: `"${id}-${size}"`, "Cache-Control": "private, no-cache" };
    if (row && type && headers.get("If-None-Match")?.includes(cached.ETag))
      return new Response(null, { status: 304, headers: cached });
    const part = row && original ? partOf(headers.get("Range"), row.bytes) : undefined;
    if (row && part && part.length <= 0)
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${row.bytes}`, "Cache-Control": "private, no-store" },
      });
    const file = row && type ? yield* files.get(objectKey(id, size), part) : null;
    if (!row || !type || !file)
      return new Response(null, {
        status: 404,
        headers: { "Cache-Control": "private, no-store" },
      });
    const saves =
      new URL(request.url).searchParams.has("download") || !(isShown(type) || !original);
    return new Response(file.body, {
      status: part ? 206 : 200,
      headers: {
        "Content-Type": type,
        "Content-Length": String(part?.length ?? file.size),
        ...(original && { "Accept-Ranges": "bytes" }),
        ...(part && {
          "Content-Range": `bytes ${part.offset}-${part.offset + part.length - 1}/${row.bytes}`,
        }),
        "Content-Disposition":
          (saves ? "attachment" : "inline") +
          (original
            ? "; filename*=UTF-8''" + encodeURIComponent(row.name).replaceAll("'", "%27")
            : ""),
        ...(!isShown(type) && { "Content-Security-Policy": "sandbox; default-src 'none'" }),
        "X-Content-Type-Options": "nosniff",
        ...cached,
      },
    });
  });

  const preview = Effect.fnUntraced(function* (ids: readonly string[]) {
    const images: Record<string, PreviewImages[string]> = {};
    let remaining = previewByteLimit;
    for (const { id, alt, variants, smallBytes } of yield* select(
      ids.slice(0, previewCount),
      eq(assets.private, false),
    )) {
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
  }: MediaDelete): Effect.fn.Return<MediaDeleted, Error, Caller> {
    const claimed = yield* run(
      db
        .update(assets)
        .set({ status: "discarding" })
        .where(
          and(
            ready,
            eq(assets.id, id),
            eq(assets.version, version),
            yield* visible,
            sql`NOT (${isNeeded()})`,
          ),
        )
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
          .returning({ id: assets.id, upload: assets.upload }),
      );
      if (!claimed.length) return;
      for (const { id, upload } of claimed)
        // The bucket may have ended it already.
        if (upload) yield* Effect.ignore(files.multipart.cancel(objectKey(id, "original"), upload));
      yield* discard(claimed);
      if (claimed.length < batchSize) return;
    }
  });

  /** An image keeps its original to itself, because a phone writes down where it was taken. */
  const published = (size: Size) =>
    and(isPublic(), size === "original" ? isNull(assets.width) : undefined);

  return {
    list,
    get,
    update,
    remove,
    getMany,
    getManyPrivate: (ids: readonly string[]) =>
      Effect.map(select(ids, eq(assets.private, true)), (rows) => rows.map(view)),
    missing,
    present,
    preview,
    discardUnfinished,
    uses: (uses: MediaUses) => void modules.push(uses),
    file: (request: Request, id: string, size: Size) =>
      Effect.flatMap(visible, (seen) => serve(request, id, size, seen)),
    read: (request: Request, id: string, size: Size) => serve(request, id, size, published(size)),
    readPrivate: (request: Request, id: string, size: Size) =>
      serve(request, id, size, eq(assets.private, true)),
  };
});

/** Shared by this module's service and its handlers. Other modules cannot import it. */
export class Library extends Context.Service<Library, Effect.Success<typeof openLibrary>>()(
  "media/Library",
) {}
