import type { MediaUpload } from "@repo/media-contract/site";
import { inspectImage, InvalidMedia } from "@repo/static-image";

export { InvalidMedia } from "@repo/static-image";

export async function validateImages(input: MediaUpload) {
  const original = inspectImage(await input.original.arrayBuffer(), true);
  const needsLarge = original.width > 640;
  if (Boolean(input.large) !== needsLarge) {
    throw new InvalidMedia("Unexpected set of image sizes.");
  }
  async function variant(file: File, limit: number) {
    const image = inspectImage(await file.arrayBuffer(), false);
    const width = Math.min(limit, original.width);
    const height = Math.max(1, Math.round((width * original.height) / original.width));
    if (image.width !== width || image.height !== height) {
      throw new InvalidMedia("The resized image has incorrect dimensions.");
    }
    return image;
  }
  const small = await variant(input.small, 640);
  return input.large
    ? { original, small, large: await variant(input.large, 1280) }
    : { original, small };
}
