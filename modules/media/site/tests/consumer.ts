import { media, type MediaSize, type MediaView } from "@pakshi/media";
import { defineSite, type Client } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({ modules: { gallery: media() } });

export async function image(
  binding: RuntimeBinding,
  id: string,
  size: MediaSize,
): Promise<Response | null> {
  const site: Client<typeof config> = createClient(config, { PAKSHI: binding });
  const photos: readonly MediaView[] = await site.gallery.getMany([id]);
  const photo = photos.find((item) => item.id === id);
  if (!photo?.variants.some((variant) => variant.size === size)) return null;
  return site.gallery.read(photo.id, size);
}

export async function rejectPrivateAccess(site: Client<typeof config>, id: string) {
  // @ts-expect-error Originals require staff access.
  await site.gallery.read(id, "original");
  // @ts-expect-error Uploads require staff access.
  await site.gallery.upload({});
  const [photo] = await site.gallery.getMany([id]);
  // @ts-expect-error Public metadata excludes private folder names.
  return photo?.folder;
}
