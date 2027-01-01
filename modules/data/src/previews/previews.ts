import { write } from "@repo/definition/texts";
import { minute } from "@repo/definition/time";
import { newSecret } from "@repo/definition/values";
import { saidTo } from "@repo/fields";
import { Call, Database, hash, rowsOf, Site, staffReader } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { chooseAddresses, withOthersOnline } from "../publishing/addresses.ts";
import { sayMoves } from "../publishing/below.ts";
import { findContent, findEntry, findRevision, languagesWith } from "../publishing/draft.ts";
import { changesElsewhere, sayLeftOut } from "../publishing/elsewhere.ts";
import { finished, showable } from "../publishing/finished.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { findForContent } from "../studio/find.ts";
import { needsPage, pathOfRow, PreviewRows, rowsOfDraft, withDraft, writeRows } from "./rows.ts";

/** A link travels no further than from Studio to a new tab. */
const linkWorksFor = 10 * minute;
export const previewLasts = 60 * minute;

/** Makes a link that shows the draft to the first browser that opens it. */
export const startPreview = Effect.fn("content.preview")(function* (
  input: StaffInput<"content.preview">,
) {
  const { sql } = yield* Database;
  const { whole: collection } = yield* findForContent(input.collection);
  yield* needsPage(collection);
  const language = yield* chooseLanguage(input.language);
  const { draft, revision } = yield* findEntry(input);
  const rows = yield* rowsOfDraft(collection, input.id, draft);
  const row = rows.find((one) => one.language === language);
  if (!row) {
    yield* finished(collection, draft, [language], input);
    return yield* Effect.die(new Error("A finished draft has no row."));
  }
  const path = pathOfRow(collection, row);
  const { languages } = (yield* Call).release.definition;
  const needsLanguage = languages.length > 1 && !collection.definition.path?.includes("$language");
  const secret = newSecret();
  yield* sql`INSERT INTO pakshi_previews ${sql.insert({
    link: yield* hash(secret),
    ends_at: (yield* Clock.currentTimeMillis) + linkWorksFor,
    collection: collection.name,
    entry: input.id,
    revision,
    path: needsLanguage ? `${path}?language=${encodeURIComponent(language)}` : path,
    rows: writeRows(rows),
  })}`;
  return { url: new URL(`/pakshi/preview/${secret}`, (yield* Site).address).href };
});

/** Says what a preview of the draft leaves out, in the words of whoever writes it. */
export const findUnfinished = Effect.fn("content.unfinished")(function* (
  input: StaffInput<"content.unfinished">,
) {
  const { whole: collection } = yield* findForContent(input.collection);
  const language = yield* chooseLanguage(input.language);
  const { draft } = yield* findEntry(input);
  const reader = yield* staffReader;
  const refusal = yield* finished(collection, draft, [language], input).pipe(
    Effect.as(undefined),
    Effect.catchTag("Refusal", Effect.succeed),
  );
  if (!refusal) return { isShown: true, missing: [], paths: [] };
  return {
    isShown: (yield* showable(collection, draft, input.id)).has(language),
    missing: write(saidTo(refusal), reader).split("\n"),
    paths: (refusal.problems ?? []).map(({ path }) => path),
  };
});

/** Says what else changes: items that other languages would leave out, and pages that move along. */
export const findLeftOut = Effect.fn("content.left_out")(function* (
  input: StaffInput<"content.left_out">,
) {
  const { whole: collection } = yield* findForContent(input.collection);
  const { draft, live } = yield* findRevision(input);
  const { languages } = (yield* Call).release.definition;
  const chosen = yield* languagesWith(collection, input.languages);
  const online = languages.filter((one) => one in live);
  const says = yield* finished(collection, draft, chosen, input).pipe(
    Effect.flatMap(({ values }) =>
      Effect.all([
        Effect.map(changesElsewhere(collection, { ...input, draft, values }), (elsewhere) =>
          sayLeftOut(collection, draft, elsewhere, languages),
        ),
        Effect.flatMap(
          chooseAddresses(collection, [withOthersOnline(collection, { ...input, values }, online)]),
          (addresses) => sayMoves(collection, addresses, chosen),
        ),
      ]),
    ),
    // Whoever publishes it hears why it can't be.
    Effect.catchTag("Refusal", () => Effect.succeed([])),
  );
  const reader = yield* staffReader;
  return says.flat().map((said) => write(said, reader));
});

const readPath = rowsOf(Schema.Struct({ path: Schema.String }));

/**
 * Gives the preview to the browser that opens its link. Nobody else can open it after that, also not
 * somebody who finds the link in the history or a log. The same browser can go back to it.
 */
export const openPreview = Effect.fn("openPreview")(function* (secret: string) {
  const { sql } = yield* Database;
  const link = yield* hash(secret);
  const now = yield* Clock.currentTimeMillis;
  const { browser: known } = yield* Call;
  const browser = newSecret();
  const [opened] = yield* readPath(sql`UPDATE pakshi_previews
    SET browser = ${yield* hash(browser)}, ends_at = ${now + previewLasts}
    WHERE link = ${link} AND browser IS NULL AND ends_at > ${now} RETURNING path`);
  if (opened) return { path: opened.path, browser };
  if (known?.preview == null) return null;
  const [again] = yield* readPath(sql`SELECT path FROM pakshi_previews
    WHERE link = ${link} AND browser = ${yield* hash(known.preview)} AND ends_at > ${now}`);
  return again ? { path: again.path, browser: known.preview } : null;
});

const Found = Schema.Struct({
  browser: Schema.String,
  ends_at: Schema.Int,
  collection: Schema.String,
  entry: Schema.String,
  revision: Schema.String,
  rows: PreviewRows,
});

const readFound = rowsOf(Found);

/** The preview that this browser is in. */
const findPreview = Effect.gen(function* () {
  const secret = (yield* Call).browser?.preview;
  if (secret == null) return undefined;
  const { sql } = yield* Database;
  const browser = yield* hash(secret);
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* readFound(sql`SELECT browser, ends_at, collection, entry, revision, rows
      FROM pakshi_previews WHERE browser = ${browser} AND ends_at > ${now}`);
  return found;
});

/** When the visitor's preview ends and whether it has the whole draft, or `null` without one. */
export const currentPreview = Effect.gen(function* () {
  const found = yield* findPreview;
  if (!found) return null;
  const { collection: name, entry: id, rows } = found;
  const languages = rows.map(({ language }) => language);
  const isWhole = yield* Effect.all([findContent(name), findEntry({ collection: name, id })]).pipe(
    Effect.flatMap(([collection, { draft }]) => finished(collection, draft, languages, { id })),
    Effect.as(true),
    // Without `problems`, the entry or its collection is gone.
    Effect.catchTag("Refusal", ({ problems }) => Effect.succeed(!problems)),
  );
  return { endsAt: found.ends_at, isWhole };
});

/** Whether this visitor may only look: at the draft of an entry, or at a build that isn't live. */
export const onlyLooks = Effect.gen(function* () {
  return (yield* Call).onlyReads || (yield* currentPreview) !== null;
});

export const endPreview = Effect.gen(function* () {
  const { sql } = yield* Database;
  const secret = (yield* Call).browser?.preview;
  if (secret == null) return;
  yield* sql`DELETE FROM pakshi_previews WHERE browser = ${yield* hash(secret)}`;
});

/**
 * The collections as this visitor may read them. In a preview, one of them has the draft of an entry
 * in it, as it was when it was last finished. Every read is the same query as always, so a page can
 * filter, sort and link to the draft as if it were published.
 */
export const collectionsToRead = Effect.gen(function* () {
  const collections = yield* Collections;
  const preview = yield* findPreview;
  if (!preview) return collections;
  const all = yield* collections.all;
  const collection = all.get(preview.collection);
  if (!collection) return collections;

  const { sql } = yield* Database;
  const { browser, entry: id } = preview;
  const entry = yield* findEntry({ collection: collection.name, id }).pipe(
    // Somebody deleted it.
    Effect.catchTag("Refusal", () => Effect.undefined),
  );
  if (!entry) return collections;
  if (entry.revision !== preview.revision) {
    const rows = yield* rowsOfDraft(collection, id, entry.draft);
    // A language that isn't finished at the moment stays as it was.
    const before = preview.rows.filter(
      ({ language }) => !rows.some((row) => row.language === language),
    );
    yield* sql`UPDATE pakshi_previews SET revision = ${entry.revision},
      rows = ${writeRows([...rows, ...before])} WHERE browser = ${browser}`;
  }
  const seen = new Map(all).set(collection.name, withDraft(collection, browser));
  // A preview is for a page of the site, which never asks for what staff see.
  return Collections.of({ ...collections, all: Effect.succeed(seen) });
});
