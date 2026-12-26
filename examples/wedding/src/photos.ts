import { refused } from "pakshi";

import { longDay } from "./dates";
import { languageOf } from "./households";
import { findHousehold } from "./invitation";
import { site } from "./site";
import type { Language } from "./wedding";

/** Whoever has the link of a household sees the photos of all of them. */
export async function readPhotos(token: string, chosen?: Language, cursor?: string) {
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

export async function savePhoto(token: string, photo: File) {
  const household = await findHousehold(token);
  const { photosFrom } = await site.data.details.get();
  if (site.today() < photosFrom) return "refused";
  try {
    await site.rateLimit("photo", { times: 200, per: "hour" });
    await site.system.data.photos.create({ photo, householdId: household.id });
    return "saved";
  } catch (error) {
    if (refused(error, "too_many")) return "tooMany";
    if (refused(error, "invalid")) return "refused";
    throw error;
  }
}
