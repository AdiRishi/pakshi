import { type Caller, Database, Files, Images, InvalidInput } from "@pakshi/runtime";
import type {
  MediaFinish,
  MediaStarted,
  MediaUpload,
  MediaUploaded,
  MediaVariant,
} from "@repo/media-contract";
import { and, eq } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { mostImageBytes, prepareImage, Refused } from "./image.js";
import { asset, objectKey, seesPrivate, visible } from "./library.js";
import { assets } from "./tables.js";

/** The bucket takes at most 10,000 parts, and each request of a visitor can hold one of these. */
export const partBytes = 8 * 1024 * 1024;
const mostParts = 10_000;

const endings = new Map([
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/png", [".png"]],
  ["image/webp", [".webp"]],
]);
const heic = ["image/heic", "image/heif"];

/** Some systems allow names that a download cannot have, such as ones with line breaks. */
function cleanName(name: string) {
  const cleaned = name
    .replaceAll(/[/\\\p{Cc}]+/gu, " ")
    .trim()
    .slice(-250)
    .trim();
  return /^\.{0,2}$/u.test(cleaned) ? "file" : cleaned;
}

/** A photo called `invoice.zip` would open as an archive, so its name ends in what it is. */
function imageName(name: string, type: string) {
  const known = endings.get(type) ?? [];
  const ends = known.some((ending) => name.toLowerCase().endsWith(ending));
  return ends ? name : name + (known[0] ?? "");
}

const isType = (type: string) => /^[a-z0-9]+\/[a-z0-9.+-]+$/u.test(type);

/** Reads one part, and refuses a larger one. */
export const readPart = Effect.fnUntraced(function* (request: Request) {
  const tooLarge = new InvalidInput({ message: `A part has at most ${partBytes} bytes.` });
  if (Number(request.headers.get("Content-Length")) > partBytes) return yield* tooLarge;
  const body = yield* Effect.promise(() => request.arrayBuffer());
  if (body.byteLength > partBytes) return yield* tooLarge;
  return new Uint8Array(body);
});

/** Takes a file in parts, so that a lost connection costs one part and not the whole file. */
export const openUploads = Effect.gen(function* () {
  const { db, run } = yield* Database;
  const files = yield* Files;
  const images = yield* Images;

  const start = Effect.fnUntraced(function* ({
    name,
    type: claimed,
    bytes,
    folder,
    alt,
    private: isPrivate,
  }: MediaUpload): Effect.fn.Return<MediaStarted, Error, Caller> {
    if (isPrivate && !(yield* seesPrivate))
      return yield* new InvalidInput({ message: "You need media.private to add a private file." });
    const [type = ""] = claimed.toLowerCase().split(";");
    if (heic.includes(type)) return { status: "refused", reason: "heic" };
    if (bytes > (endings.has(type) ? mostImageBytes : mostParts * partBytes))
      return { status: "refused", reason: "size" };
    const id = crypto.randomUUID();
    const upload = yield* files.multipart.start(objectKey(id, "original"));
    yield* run(
      db.insert(assets).values({
        id,
        status: "staging",
        name: cleanName(name),
        type: isType(type) ? type : "application/octet-stream",
        bytes,
        variants: [],
        smallBytes: 0,
        upload,
        private: isPrivate,
        createdAt: yield* Clock.currentTimeMillis,
        folder,
        alt,
        archived: false,
        version: crypto.randomUUID(),
      }),
    );
    return { status: "started", id, partBytes };
  });

  const find = Effect.fnUntraced(function* (id: string) {
    const [row] = yield* run(
      db
        .select()
        .from(assets)
        .where(and(eq(assets.id, id), yield* visible)),
    );
    return row;
  });

  const put = Effect.fnUntraced(function* (id: string, part: number, body: Uint8Array) {
    const row = yield* find(id);
    if (!row?.upload) return yield* new InvalidInput({ message: "This upload has ended." });
    const expected = Math.min(partBytes, row.bytes - (part - 1) * partBytes);
    if (body.byteLength !== expected)
      return yield* new InvalidInput({ message: `Part ${part} needs ${expected} bytes.` });
    return yield* files.multipart.put(objectKey(id, "original"), row.upload, part, body);
  });

  /** Puts the parts together. An earlier request can have done it before its reply was lost. */
  const join = (key: string, upload: string, parts: readonly string[]) =>
    files.multipart.finish(key, upload, parts).pipe(
      Effect.catchTag("FileError", (error) =>
        Effect.gen(function* () {
          const file = yield* files.get(key, { offset: 0, length: 1 });
          if (!file) return yield* error;
          yield* Effect.promise(() => file.body.cancel());
        }),
      ),
    );

  /** Reads an image and makes its copies. Undefined for any other file. */
  const recognise = Effect.fnUntraced(function* (row: typeof assets.$inferSelect) {
    const tooLarge = row.bytes > mostImageBytes;
    // The first bytes of a large image are enough to refuse it, whatever type it was sent with.
    const start = tooLarge ? { offset: 0, length: 64 } : undefined;
    const file = yield* files.get(objectKey(row.id, "original"), start);
    if (!file) return yield* Effect.fail(new Error("The upload expired."));
    const body = yield* Effect.promise(() => file.arrayBuffer());
    return yield* prepareImage(images, body).pipe(
      Effect.catchTag("Refused", (refused) =>
        refused.reason === "type" && !endings.has(row.type)
          ? Effect.undefined
          : Effect.succeed(
              tooLarge && refused.reason !== "heic" ? new Refused({ reason: "size" }) : refused,
            ),
      ),
    );
  });

  const finish = Effect.fnUntraced(function* ({
    id,
    parts,
  }: MediaFinish): Effect.fn.Return<MediaUploaded, Error, Caller> {
    const row = yield* find(id);
    // The answer to an earlier request can be lost.
    if (row?.status === "ready") return { status: "saved", file: asset(row) };
    if (!row || row.status !== "staging")
      return yield* new InvalidInput({ message: "This upload has ended." });
    if (parts.length !== Math.ceil(row.bytes / partBytes))
      return yield* new InvalidInput({ message: "Some parts are missing." });
    const key = objectKey(id, "original");
    if (row.upload) {
      yield* join(key, row.upload, parts);
      yield* run(db.update(assets).set({ upload: null }).where(eq(assets.id, id)));
    }
    const image = yield* recognise(row);
    if (image && "reason" in image) {
      yield* run(db.update(assets).set({ status: "discarding" }).where(eq(assets.id, id)));
      yield* files.delete([key]);
      yield* run(db.delete(assets).where(eq(assets.id, id)));
      return { status: "refused", reason: image.reason };
    }
    const { original, copies = [] } = image ?? {};
    for (const copy of copies) yield* files.put(objectKey(id, copy.size), copy.bytes);
    const [own] = yield* run(
      db
        .update(assets)
        .set({
          status: "ready",
          ...(original && {
            name: imageName(row.name, original.type),
            type: original.type,
            width: original.width,
            height: original.height,
          }),
          variants: copies.map((copy): MediaVariant => ({
            size: copy.size,
            width: copy.width,
            height: copy.height,
            type: "image/webp",
          })),
          smallBytes: copies.find(({ size }) => size === "small")?.bytes.byteLength ?? 0,
        })
        .where(and(eq(assets.id, id), eq(assets.status, "staging")))
        .returning(),
    );
    // Studio can ask twice, and then only one of the two requests saves the row.
    const saved = own ?? (yield* find(id));
    if (saved?.status !== "ready") return yield* Effect.fail(new Error("The upload expired."));
    return { status: "saved", file: asset(saved) };
  });

  return { start, put, finish };
});
