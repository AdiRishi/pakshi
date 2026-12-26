import { imageWidths, type ImageWidth } from "@repo/definition/wire";
import { log } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { cleanPicture, readPicture } from "../pictures/image.ts";

/** Cloudflare Images made no copy, for example because the plan's limit for the month is reached. */
class CopyFailed extends Schema.TaggedError<CopyFailed, { readonly brand: unique symbol }>(
  "@repo/files/CopyFailed",
)("CopyFailed", { cause: Schema.Defect() }) {}

/** The connection ended before the whole part was there. */
class PartBroken extends Schema.TaggedError<PartBroken, { readonly brand: unique symbol }>(
  "@repo/files/PartBroken",
)("PartBroken", { cause: Schema.Defect() }) {}

interface NewPart {
  readonly id: string;
  /** From `startParts`. */
  readonly upload: string;
  readonly number: number;
  readonly body: ReadableStream;
  readonly size: number;
}

/** The bytes of the files. A bucket that fails is a defect, because no caller can do anything. */
export class Storage extends Context.Service<
  Storage,
  {
    readonly put: (id: string, body: Blob) => Effect.Effect<void>;
    readonly read: (id: string, range?: R2Range) => Effect.Effect<R2ObjectBody | null>;
    /** Where the bytes of a file are in the bucket, for an answer that names them. */
    readonly keyOf: (id: string) => string;
    /** A smaller WebP of an image. `null` if there can't be one, and then the original must do. */
    readonly findCopy: (
      id: string,
      width: ImageWidth,
    ) => Effect.Effect<{ readonly key: string; readonly size: number } | null>;
    /** Opens a file that arrives in parts, and gives the name that R2 has for the upload. */
    readonly startParts: (id: string) => Effect.Effect<string>;
    /** Gives the tag of the part, which `joinParts` needs. */
    readonly putPart: (part: NewPart) => Effect.Effect<string, PartBroken>;
    /** It does nothing if they are one file already. */
    readonly joinParts: (
      id: string,
      upload: string,
      parts: readonly R2UploadedPart[],
    ) => Effect.Effect<void>;
    readonly dropParts: (id: string, upload: string) => Effect.Effect<void>;
    /** At most 100 files at a time, with their copies. */
    readonly remove: (ids: readonly string[]) => Effect.Effect<void>;
  }
>()("@repo/files/Storage") {
  static readonly layer = (bucket: R2Bucket, images: ImagesBinding) =>
    Layer.succeed(Storage, make(bucket, images));
}

const keyOf = (id: string) => `files/${id}`;
const copyKeyOf = (id: string, width: ImageWidth) => `files/${id}/${width}`;

/** What makes each Exif orientation upright. Cloudflare flips before it rotates. */
const upright = new Map<number, ImageTransform>([
  [2, { flip: "h" }],
  [3, { rotate: 180 }],
  [4, { flip: "v" }],
  [5, { flip: "h", rotate: 270 }],
  [6, { rotate: 90 }],
  [7, { flip: "h", rotate: 90 }],
  [8, { rotate: 270 }],
]);

function make(bucket: R2Bucket, images: ImagesBinding): Storage["Service"] {
  const get = (key: string, options?: R2GetOptions) =>
    Effect.promise(() => bucket.get(key, options));

  /** Cloudflare counts each width of an image once a month, so a copy is made once and kept. */
  const makeCopy = Effect.fnUntraced(function* (id: string, width: ImageWidth) {
    const original = yield* get(keyOf(id));
    if (!original) return;
    const bytes = new Uint8Array(yield* Effect.promise(() => original.arrayBuffer()));
    const picture = yield* readPicture(bytes);
    // The turn is in the transformation, so nothing may be left in the photo that turns it again.
    const photo =
      picture.type === "image/jpeg"
        ? yield* cleanPicture(bytes, { ...picture, orientation: 1 })
        : new Blob([bytes]);
    const turn = picture.type === "image/jpeg" ? upright.get(picture.orientation) : undefined;
    const copy = yield* Effect.tryPromise({
      try: async () => {
        const result = await images
          .input(photo.stream())
          .transform({ ...turn, width, fit: "scale-down" })
          .output({ format: "image/webp" });
        return result.response().arrayBuffer();
      },
      catch: (cause) => new CopyFailed({ cause }),
    });
    yield* Effect.promise(() => bucket.put(copyKeyOf(id, width), copy));
  });

  return {
    put: (id, body) => Effect.asVoid(Effect.promise(() => bucket.put(keyOf(id), body))),
    read: (id, range) => get(keyOf(id), range && { range }),
    keyOf,
    findCopy: Effect.fn("Storage.findCopy")(function* (id, width) {
      const key = copyKeyOf(id, width);
      const head = Effect.promise(() => bucket.head(key));
      const known = yield* head;
      if (known) return { key, size: known.size };
      const made = yield* makeCopy(id, width).pipe(
        Effect.andThen(head),
        Effect.catch((error) =>
          log
            .warning("An image is sent in full size, because its copy failed", error)
            .pipe(Effect.as(null)),
        ),
      );
      return made && { key, size: made.size };
    }),
    startParts: (id) =>
      Effect.promise(async () => (await bucket.createMultipartUpload(keyOf(id))).uploadId),
    putPart: ({ id, upload, number, body, size }) =>
      Effect.tryPromise({
        try: async () => {
          // It fails if there are more or fewer bytes, so half a part never counts as arrived.
          const whole = new FixedLengthStream(size);
          const [part] = await Promise.all([
            bucket.resumeMultipartUpload(keyOf(id), upload).uploadPart(number, whole.readable),
            body.pipeTo(whole.writable),
          ]);
          return part.etag;
        },
        catch: (cause) => new PartBroken({ cause }),
      }),
    joinParts: (id, upload, parts) =>
      Effect.promise(async () => {
        if (await bucket.head(keyOf(id))) return;
        await bucket.resumeMultipartUpload(keyOf(id), upload).complete([...parts]);
      }),
    dropParts: (id, upload) =>
      Effect.promise(() => bucket.resumeMultipartUpload(keyOf(id), upload).abort()),
    remove: (ids) =>
      Effect.promise(() =>
        bucket.delete(
          ids.flatMap((id) => [keyOf(id), ...imageWidths.map((width) => copyKeyOf(id, width))]),
        ),
      ),
  };
}
