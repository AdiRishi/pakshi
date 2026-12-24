import type { MediaUses } from "@pakshi/media-service";
import type { Database } from "@pakshi/runtime";
import type { ContentOptions } from "@repo/content-contract";
import { readableName } from "@repo/fields";
import { eq, exists, or, sql, type SQLWrapper } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";

import type { Editor } from "./editor.js";
import { entries, images, revisions, schedules, translations } from "./tables.js";

const mostNamed = 10;

/**
 * An image is public while a live entry shows it. Drafts and scheduled revisions need it too, also
 * in a field that this release hides. History does not, so it cannot keep an image forever.
 */
export function mediaUses(
  { db, batch }: Database["Service"],
  { describe }: Editor,
  { collections, locales, defaultLocale }: ContentOptions,
): MediaUses {
  /** Finds the ID anywhere in the JSON, however deep the group or block that holds it. */
  const mentions = (document: SQLiteColumn, image: SQLWrapper) =>
    sql`instr(${document}, ${image}) > 0`;
  const found = { found: sql`1` };
  const planned = () =>
    db.select(found).from(schedules).innerJoin(revisions, eq(revisions.id, schedules.revision));

  return {
    public: (image) => exists(db.select(found).from(images).where(eq(images.image, image))),
    needed: (image) =>
      sql`(${or(
        exists(db.select(found).from(entries).where(mentions(entries.shared, image))),
        exists(db.select(found).from(translations).where(mentions(translations.data, image))),
        exists(planned().where(mentions(revisions.data, image))),
      )})`,
    find: Effect.fnUntraced(function* (id) {
      const image = sql`${id}`;
      const place = { id: entries.id, collection: entries.collection };
      const inDefault = sql<string>`${defaultLocale}`.as("locale");
      // An entry can have one row for each language.
      const most = mostNamed * locales.length;
      const found = yield* batch([
        db
          .select({ ...place, locale: inDefault })
          .from(entries)
          .where(mentions(entries.shared, image))
          .limit(most),
        db
          .select({ ...place, locale: translations.locale })
          .from(translations)
          .innerJoin(entries, eq(entries.id, translations.entry))
          .where(mentions(translations.data, image))
          .limit(most),
        db
          .select({ ...place, locale: images.locale })
          .from(images)
          .innerJoin(entries, eq(entries.id, images.entry))
          .where(eq(images.image, id))
          .limit(most),
        db
          .select({ ...place, locale: schedules.locale })
          .from(schedules)
          .innerJoin(revisions, eq(revisions.id, schedules.revision))
          .innerJoin(entries, eq(entries.id, schedules.entry))
          .where(mentions(revisions.data, image))
          .limit(most),
      ]);
      const byEntry = Map.groupBy(found.flat(), (use) => use.id);
      const named = yield* describe(
        [...byEntry.values()].slice(0, mostNamed).flatMap(([first]) => first ?? []),
      );
      return named.map(({ collection, id: entry, title }) => {
        const shownIn = byEntry.get(entry)?.map(({ locale }) => locale) ?? [];
        const [locale = defaultLocale] = shownIn.includes(defaultLocale) ? [] : shownIn;
        const { label = readableName(collection) } = collections[collection] ?? {};
        const query = new URLSearchParams({ locale }).toString();
        return {
          label,
          title,
          open: `/content/${collection}/${encodeURIComponent(entry)}?${query}`,
        };
      });
    }),
  };
}
