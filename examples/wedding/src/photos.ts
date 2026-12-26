import { longDay } from "./dates";
import { languageOf } from "./households";
import { findHousehold } from "./invitation";
import { site } from "./site";
import type { Language } from "./wedding";

/** Whoever has the link of a household sees the photos of all of them. */
export async function readPhotos(
  token: string,
  chosen: Language | null = null,
  cursor: string | null = null,
) {
  const household = await findHousehold(token);
  const language = chosen ?? languageOf[household.language];
  const [{ photosFrom }, { items, nextCursor }] = await Promise.all([
    site.data.details.get(),
    site.system.data.photos.list({
      orderBy: { createdAt: "desc" },
      limit: 30,
      cursor,
      include: { household: true },
    }),
  ]);
  return {
    language,
    mayAdd: site.today() >= photosFrom,
    photosFrom: longDay(photosFrom, language),
    photos: items.map(({ id, photo, household: from }) => ({ id, photo, from: from?.name })),
    nextCursor,
  };
}

/** `false` before the day on which the first photos are welcome. */
export async function savePhoto({ token, photo }: { token: string; photo: File }) {
  const household = await findHousehold(token);
  const { photosFrom } = await site.data.details.get();
  if (site.today() < photosFrom) return false;
  await site.system.data.photos.create({ photo, householdId: household.id });
  return true;
}
