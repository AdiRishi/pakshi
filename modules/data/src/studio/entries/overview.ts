import { isOfShop, isSameEverywhere } from "@repo/definition";
import { Call } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import type { Listed } from "../../contract/staff/content.ts";
import { findUnfinished } from "../../previews/previews.ts";
import { chooseLanguage } from "../../reading/scope.ts";
import { Collections } from "../../schema/collections.ts";
import { contentFor } from "../content-rights.ts";
import { listEntries } from "./list.ts";

/** The whole list is one press away. */
const most = 10;

/** The beginning of a list with how many it has, the last changed first. */
const startOf = (
  collection: string,
  language: string,
  show: StaffInput<"content.list">["show"],
  limit = most,
) =>
  Effect.map(
    listEntries({
      collection,
      language,
      show,
      limit,
      search: null,
      where: {},
      orderBy: [],
      cursor: null,
      total: true,
    }),
    ({ items, total }) => ({ items, total: total ?? 0 }),
  );

/** The content that this person may read, as the site defines it. */
const readable = Effect.gen(function* () {
  const { theirs } = yield* contentFor("read");
  const all = yield* Collections.all;
  return theirs.flatMap((name) => {
    const definition = all.get(name)?.definition;
    return definition ? [{ name, definition }] : [];
  });
});

type Waiting = typeof Listed.Type & { readonly collection: string };
const isAsked = ({ review }: Waiting) => review?.kind === "asked";

/** Where all content of the site stands. What a shop sells has pages of its own. */
export const openOverview = Effect.fn("content.overview")(function* () {
  const { languages } = (yield* Call).release.definition;
  const start = (name: string, show: StaffInput<"content.list">["show"], limit?: number) =>
    startOf(name, languages[0], show, limit);
  const site = (yield* readable).filter(({ name }) => !isOfShop(name));

  const singles = yield* Effect.forEach(
    site.filter(({ definition }) => definition.made === "single"),
    ({ name }) =>
      Effect.map(start(name, "all", 1), ({ items: [entry = null] }) => ({
        collection: name,
        entry,
      })),
  );
  const lists = yield* Effect.forEach(
    site.filter(({ definition }) => definition.made === "content"),
    ({ name }) =>
      Effect.map(
        Effect.all({
          online: start(name, "published", 1),
          drafts: start(name, "draft"),
          changed: start(name, "changed"),
          review: start(name, "review"),
          scheduled: start(name, "scheduled"),
        }),
        (found) => ({ collection: name, ...found }),
      ),
  );

  const waiting: readonly Waiting[] = [
    ...singles.flatMap(({ collection, entry }) =>
      entry && (!entry.published.length || entry.changed.length || entry.scheduled || entry.review)
        ? [{ ...entry, collection }]
        : [],
    ),
    ...lists.flatMap(({ collection, drafts, changed, review, scheduled }) =>
      Arr.dedupeWith(
        [drafts, changed, review, scheduled].flatMap(({ items }) => items),
        (one, other) => one.id === other.id,
      ).map((entry) => ({ ...entry, collection })),
    ),
  ];
  return {
    singles,
    lists: lists.map(({ collection, online, drafts, changed, review, scheduled }) => ({
      collection,
      online: online.total,
      drafts: drafts.total,
      changed: changed.total,
      review: review.total,
      scheduled: scheduled.total,
    })),
    // Somebody waits for an answer to these.
    waiting: waiting
      .toSorted(
        (one, other) =>
          Number(isAsked(other)) - Number(isAsked(one)) || other.updatedAt - one.updatedAt,
      )
      .slice(0, most),
  };
});

/** What visitors can't read yet in one language, and how far each draft of it is. */
export const openTranslations = Effect.fn("content.translations")(function* (
  input: StaffInput<"content.translations">,
) {
  const language = yield* chooseLanguage(input.language);
  const translated = (yield* readable).filter(({ definition }) => !isSameEverywhere(definition));
  const found = yield* Effect.forEach(
    translated,
    Effect.fnUntraced(function* ({ name: collection }) {
      const changed = yield* startOf(collection, language, { changedIn: language });
      const missing = yield* startOf(collection, language, { missingIn: language });
      const items = yield* Effect.forEach(missing.items, (entry) =>
        Effect.map(findUnfinished({ collection, id: entry.id, language }), (unfinished) => ({
          ...entry,
          unfinished: unfinished.missing.length,
        })),
      );
      return { collection, changed, missing: { items, total: missing.total } };
    }),
  );
  return found.filter(({ changed, missing }) => changed.total > 0 || missing.total > 0);
});
