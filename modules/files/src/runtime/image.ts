import { Refusal } from "@repo/runtime";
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

const refused = (message: string) => new Refusal({ code: "invalid", message });

/** Finds out from the bytes what an image is. The name and the type of an upload can be wrong. */
export const readPicture = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const {
    type: format = "",
    orientation = 1,
    width,
    height,
  } = yield* Effect.try({
    try: () => imageSize(bytes),
    catch: () => refused("This isn't an image, or it is damaged."),
  });
  if (format === "heic" || format === "heif")
    return yield* refused("Browsers can't show HEIC photos. Export it as a JPEG first.");
  const type = types.get(format);
  if (!type) return yield* refused("Use a JPEG, PNG, WebP, GIF or AVIF image.");
  if (!width || !height) return yield* refused("This image is damaged.");
  if (Math.max(width, height) > longestSide)
    return yield* refused(`This image is longer than ${longestSide} pixels. Make it smaller.`);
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
    catch: () => refused("This image is damaged."),
  });
