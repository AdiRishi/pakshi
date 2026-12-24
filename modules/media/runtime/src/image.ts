import { InvalidInput } from "@pakshi/runtime";
import type { MediaUpload } from "@repo/media-contract";
import { inspectImage, InvalidMedia } from "@repo/static-image";
import * as Effect from "effect/Effect";

async function inspectUpload(input: MediaUpload) {
  const original = inspectImage(await input.original.arrayBuffer(), true);
  if (Boolean(input.large) !== original.width > 640)
    throw new InvalidMedia("Unexpected set of image sizes.");
  async function variant(file: File, limit: number) {
    const image = inspectImage(await file.arrayBuffer(), false);
    const width = Math.min(limit, original.width);
    const height = Math.max(1, Math.round((width * original.height) / original.width));
    if (image.width !== width || image.height !== height)
      throw new InvalidMedia("The resized image has incorrect dimensions.");
    return image;
  }
  const small = await variant(input.small, 640);
  return { original, small, large: input.large && (await variant(input.large, 1280)) };
}

export const validateImages = (input: MediaUpload) =>
  Effect.tryPromise({
    try: () => inspectUpload(input),
    catch: (error) =>
      error instanceof InvalidMedia
        ? new InvalidInput({ message: error.message })
        : new Error("The image could not be read.", { cause: error }),
  });
