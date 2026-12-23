import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { z } from "zod";

import { locales } from "./locale";
import { publishedPhoto } from "./photo";

const locale = z.enum(locales);

/** A cursor only continues the query that produced it, so later pages keep the first page's time. */
export const calendarPage = z.object({ asOf: z.iso.datetime(), cursor: z.string().min(1) });

export const listWalks = createServerFn()
  .validator(z.object({ locale, page: calendarPage.optional() }))
  .handler(async ({ context, data: { locale, page } }) => {
    const asOf = page ? new Date(page.asOf) : new Date();
    const { items, nextCursor } = await context.site.content.walks.list({
      locale,
      fallback: true,
      where: { startsAt: { gte: asOf } },
      orderBy: { startsAt: "asc" },
      limit: 50,
      ...(page && { cursor: page.cursor }),
    });
    return {
      asOf,
      walks: items,
      later: nextCursor ? { asOf: asOf.toISOString(), cursor: nextCursor } : null,
      origin: getRequestUrl().origin,
    };
  });

export const getWalk = createServerFn()
  .validator(z.object({ locale, address: z.string() }))
  .handler(async ({ context, data: { locale, address } }) => {
    const { walks } = context.site.content;
    const query = { locale, fallback: true, include: { leader: true } } as const;
    const bySlug = await walks.list({ ...query, where: { slug: address }, limit: 1 });
    const walk = bySlug.items[0] ?? (await walks.get(address, query));
    if (!walk) return null;
    const { photo: photoId, photoAlt } = walk.data;
    const [translations, [photo]] = await Promise.all([
      Promise.all(
        locales.map(async (other) => {
          const entry = await walks.get(walk.id, { locale: other, fallback: true });
          return entry && { locale: other, translated: entry.locale === other };
        }),
      ),
      photoId ? context.site.media.getMany([photoId]) : [],
    ]);
    return {
      walk,
      translations: translations.filter((translation) => translation !== null),
      photo: photo && publishedPhoto(photo, photoAlt),
      setOff: walk.data.startsAt < new Date(),
      origin: getRequestUrl().origin,
    };
  });

export function walkAddress({ id, data }: { id: string; data: { slug?: string } }) {
  return data.slug || id;
}
