import type { ImageWidth } from "@repo/definition/wire";
import { log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { cleanPicture, readPicture } from "../pictures/image.ts";

/** Cloudflare Images made no copy, for example because the plan's limit for the month is reached. */
class CopyFailed extends Schema.TaggedError<CopyFailed, { readonly brand: unique symbol }>(
  "@repo/files/CopyFailed",
)("CopyFailed", { cause: Schema.Defect() }) {}

/** Where a smaller copy of an image is, beside the image. */
export const copyKeyOf = (key: string, width: ImageWidth) => `${key}/${width}`;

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

const shrink = Effect.fnUntraced(function* (
  images: ImagesBinding,
  original: R2ObjectBody,
  width: ImageWidth,
) {
  const bytes = new Uint8Array(yield* Effect.promise(() => original.arrayBuffer()));
  const picture = yield* readPicture(bytes);
  // The turn is in the transformation, so nothing may be left in the photo that turns it again.
  const photo =
    picture.type === "image/jpeg"
      ? yield* cleanPicture(bytes, { ...picture, orientation: 1 })
      : new Blob([bytes]);
  const turn = picture.type === "image/jpeg" ? upright.get(picture.orientation) : undefined;
  return yield* Effect.tryPromise({
    try: async () => {
      const result = await images
        .input(photo.stream())
        .transform({ ...turn, width, fit: "scale-down" })
        .output({ format: "image/webp" });
      return result.response().arrayBuffer();
    },
    catch: (cause) => new CopyFailed({ cause }),
  });
});

/**
 * A smaller WebP of an image, or `null` if there can't be one, and then the original must do. It
 * holds the whole photo in memory, so it belongs into the Worker in front of the site's object. There
 * a page with many new photos can't take the memory of what everybody else waits for.
 *
 * Cloudflare counts each width of an image once a month, so a copy is made once and kept. The visitor
 * gets it also if it can't be kept.
 */
export const readCopy = Effect.fn("readCopy")(function* (
  { bucket, images }: { readonly bucket: R2Bucket; readonly images: ImagesBinding },
  key: string,
  width: ImageWidth,
) {
  const copyKey = copyKeyOf(key, width);
  const known = yield* Effect.promise(() => bucket.get(copyKey));
  if (known) return { body: known.body, size: known.size };
  const original = yield* Effect.promise(() => bucket.get(key));
  if (!original) return null;
  const copy = yield* shrink(images, original, width).pipe(
    Effect.catch((error) =>
      log
        .warning("An image is sent in full size, because its copy failed", error)
        .pipe(Effect.as(null)),
    ),
  );
  if (copy === null) return null;
  yield* Effect.tryPromise(async () => {
    await bucket.put(copyKey, copy);
    // Somebody can have erased the photo while its copy was made.
    if (!(await bucket.head(key))) await bucket.delete(copyKey);
  }).pipe(Effect.catch((error) => log.warning("A smaller copy of an image wasn't kept", error)));
  return { body: copy, size: copy.byteLength };
});
