import type { Media } from "@pakshi/media-service";
import type { Database, Environment } from "@pakshi/runtime";
import { insertIf, invalid } from "@repo/collections";
import type { Decision, Entry, PreviewGrant } from "@repo/content-contract";
import { mediaReferences } from "@repo/fields";
import { and, eq, exists, gt, lte, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { shownValues, loadSnapshots, versionOf } from "./drafts.js";
import type { Editor } from "./editor.js";
import type { PublicQueries } from "./queries.js";
import type { Storage } from "./storage.js";
import { entries, previews } from "./tables.js";
import { digest } from "./values.js";

const lifetime = 60_000;

/** A single-use link to one draft, exactly as staff saw it. */
export function openPreviews(
  database: Database["Service"],
  storage: Storage,
  { siteOrigin }: Environment["Service"],
  { find }: Editor,
  { show }: PublicQueries,
  media: Media["Service"] | undefined,
) {
  const { db, run, batch } = database;

  const load = Effect.fnUntraced(function* (collection: string, id: string, locale: string) {
    const fields = yield* find(collection, locale);
    const stored = yield* storage.find(collection);
    const snapshot = stored && (yield* loadSnapshots(database, stored, [id], locale)).get(id);
    return snapshot && { fields, snapshot, version: yield* versionOf(snapshot, locale, fields) };
  });

  const issue = Effect.fnUntraced(function* (
    collection: string,
    { id, locale, version }: Decision,
  ): Effect.fn.Return<PreviewGrant | null, Error> {
    if (!siteOrigin) return yield* invalid("This Runtime does not know the site's address.");
    const draft = yield* load(collection, id, locale);
    if (draft?.version !== version) return null;
    const token = crypto.randomUUID();
    const now = yield* Clock.currentTimeMillis;
    const expiresAt = now + lifetime;
    const unchanged = exists(
      db
        .select({ found: sql`1` })
        .from(entries)
        .where(eq(entries.version, draft.snapshot.entry.version)),
    );
    const grant = { digest: yield* digest(token), entry: id, locale, version, expiresAt };
    const [, issued] = yield* batch([
      db.delete(previews).where(lte(previews.expiresAt, now)),
      insertIf(db, previews, grant, unchanged).returning(),
    ]);
    if (!issued.length) return null;
    return { token, expiresAt, url: new URL("/__pakshi/preview", siteOrigin).href };
  });

  /** Reads the draft once. References resolve as they would for a visitor. */
  const redeem = Effect.fnUntraced(function* (
    token: string,
    fallback: boolean,
  ): Effect.fn.Return<Entry | null, Error> {
    const [grant] = yield* run(
      db
        .delete(previews)
        .where(
          and(
            eq(previews.digest, yield* digest(token)),
            gt(previews.expiresAt, yield* Clock.currentTimeMillis),
          ),
        )
        .returning(),
    );
    if (!grant) return null;
    const { entry: id, locale, version } = grant;
    const [found] = yield* run(
      db.select({ collection: entries.collection }).from(entries).where(eq(entries.id, id)),
    );
    if (!found) return null;
    const { collection } = found;
    const draft = yield* load(collection, id, locale);
    if (draft?.version !== version) return null;
    const { fields, snapshot } = draft;
    const data = shownValues(fields, snapshot);
    const entry = yield* show({ collection, id, locale, revision: version, data }, fallback);
    const images = mediaReferences(fields, data).map(({ id }) => id);
    return media && images.length
      ? { ...entry, previewImages: yield* media.preview(images) }
      : entry;
  });

  return { issue, redeem };
}
