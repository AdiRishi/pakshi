import { staffRefusal, type Words } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { imageSize } from "image-size";

import { withoutCameraDetails } from "./camera-details.ts";

/** What every browser can show, by the names that `image-size` uses. */
const types = new Map([
  ["jpg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
  ["gif", "image/gif"],
  ["avif", "image/avif"],
]);
/** Cloudflare Images can't make a smaller copy of anything longer. */
const longestSide = 12_000;

export interface Picture {
  readonly type: string;
  /** As people see it, so after it has been turned. */
  readonly width: number;
  readonly height: number;
  /** From 1 to 8, as in Exif. 1 is upright. */
  readonly orientation: number;
}

const refused = (words: Words) => staffRefusal("invalid", words);
const damaged: Words = { en: "This image is damaged.", fr: "Cette image est abîmée." };

/** Finds out from the bytes what an image is. The name and the type of an upload can be wrong. */
export const readPicture = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const {
    type: format = "",
    orientation = 1,
    width,
    height,
  } = yield* Effect.try({
    try: () => imageSize(bytes),
    catch: () =>
      refused({
        en: "This isn't an image, or it is damaged.",
        fr: "Ce n'est pas une image, ou elle est abîmée.",
      }),
  });
  if (format === "heic" || format === "heif")
    return yield* refused({
      en: "Browsers can't show HEIC photos. Export it as a JPEG first.",
      fr: "Les navigateurs n'affichent pas les photos HEIC. Exportez-la d'abord en JPEG.",
    });
  const type = types.get(format);
  if (!type)
    return yield* refused({
      en: "Use a JPEG, PNG, WebP, GIF or AVIF image.",
      fr: "Utilisez une image JPEG, PNG, WebP, GIF ou AVIF.",
    });
  if (!width || !height) return yield* refused(damaged);
  if (Math.max(width, height) > longestSide)
    return yield* refused({
      en: `This image is longer than ${longestSide} pixels. Make it smaller.`,
      fr: `Cette image fait plus de ${longestSide} pixels de long. Réduisez-la.`,
    });
  const picture: Picture =
    orientation >= 5
      ? { type, orientation, width: height, height: width }
      : { type, orientation, width, height };
  return picture;
});

/** The photo without the details that a camera adds, such as the place where it was taken. */
export const cleanPicture = (bytes: Uint8Array<ArrayBuffer>, { type, orientation }: Picture) =>
  Effect.try({
    try: () =>
      type === "image/jpeg" ? withoutCameraDetails(bytes, orientation) : new Blob([bytes]),
    catch: () => refused(damaged),
  });
