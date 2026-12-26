import { addressesIn, filesIn, inside, namedFiles, problemAt, refuseProblems } from "@repo/fields";
import { type Accepts, Files } from "@repo/files";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { type Collection, fieldsOf } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Draft, EntryName } from "./draft.ts";

interface Place {
  readonly id: string;
  readonly private: boolean;
  readonly accepts: Accepts;
  /** The field that has it. The texts for search engines have none. */
  readonly field?: string;
}

/** Each place of a draft that has a file, as the site's definition is now. */
export const placesOf = (
  { definition }: Collection,
  { shared, languages, seo }: Draft,
): readonly Place[] => [
  ...[shared, ...Object.values(languages)].flatMap((values) =>
    Object.entries(fieldsOf(definition)).flatMap(([field, one]) =>
      filesIn({ [field]: one }, values).map((use) => ({ ...use, field })),
    ),
  ),
  ...Object.values(seo).flatMap(({ image }) =>
    image ? [{ id: image[0], private: false, accepts: { image: true } }] : [],
  ),
];

/**
 * Refuses a file that somebody has kept for something else: for a record, a form or a private field.
 * On a page, everybody could open it. `before` is the draft that this one changes.
 */
export const refuseKeptFiles = Effect.fnUntraced(function* (
  collection: Collection,
  entry: string,
  before: Draft,
  draft: Draft,
) {
  const keyOf = ({ id, private: isPrivate }: Place) => `${isPrivate} ${id}`;
  const known = new Set(placesOf(collection, before).map(keyOf));
  const added = placesOf(collection, draft).filter((place) => place.id && !known.has(keyOf(place)));
  if (!added.length) return;
  const files = yield* Files;
  const ids = [...new Set(added.map(({ id }) => id))];
  const found = yield* files.describe(ids, { private: false });
  const users = Map.groupBy(yield* files.usersOf(ids), ({ file }) => file);
  const isKept = ({ id, private: isPrivate }: Place) => {
    const file = found.get(id);
    const owners = users.get(id) ?? [];
    if (!file || file.isInLibrary || !owners.length) return false;
    const isOwn = owners.every(
      ({ owner }) => owner.collection === collection.name && owner.id.startsWith(`${entry}/`),
    );
    // Subtitles are never in the library, and an earlier version can give them back.
    if (isOwn && (isPrivate || file.type === subtitles)) return false;
    return !(isPrivate && owners.every(({ owner }) => owner.collection === collection.name));
  };
  const problems = added.filter(isKept).map(({ field }) =>
    problemAt(inside([], field ?? "seo", (field && fieldsOf(collection.definition)[field]) || {}), {
      is: "refused file",
      why: forStaff.said("media.kept"),
      fix: undefined,
    }),
  );
  yield* refuseProblems(collection.name, problems);
});
const subtitles = "text/vtt";

/** The files that a draft or a version names, in any language and for any release. */
export const filesOfDraft = ({ shared, languages, seo }: Draft) => {
  const pictures = Object.values(seo).flatMap(({ image }) => (image ? [image[0]] : []));
  const values = [shared, ...Object.values(languages)].flatMap(namedFiles);
  return [...new Set([...values, ...pictures])];
};

/** The addresses of files that a draft or a version has in its texts. */
export const addressesOfDraft = ({ shared, languages }: Draft) =>
  [shared, ...Object.values(languages)].flatMap(addressesIn);

/**
 * An entry uses files as a draft, as what somebody planned, as what visitors see and in its versions,
 * and lets go of each by itself. Only a version doesn't keep staff from deleting a file.
 */
export const ownerOf = {
  draft: ({ collection, id }: EntryName) => ({ collection, id: `${id}/draft` }),
  plan: ({ collection, id }: EntryName) => ({ collection, id: `${id}/planned` }),
  online: ({ collection, id }: EntryName) => ({ collection, id: `${id}/online` }),
  version: ({ collection, id }: EntryName, version: string) => ({
    collection,
    id: `${id}/version/${version}`,
    isWeak: true,
  }),
};

/**
 * Keeps the files of an entry in the library, without those of private fields. `first` is the
 * language of what all of them share. With it, a picture that nobody has described in the library
 * gets its description from here.
 */
export const keepInLibrary = Effect.fnUntraced(function* (
  collection: Collection,
  { shared, languages, seo }: Draft,
  first?: string,
): Effect.fn.Return<readonly Statement<object>[], never, Files> {
  const fields = fieldsOf(collection.definition);
  const found = new Map<string, Record<string, string>>();
  const add = (id: string, language: string | undefined, alt = "") => {
    const all = found.get(id) ?? {};
    found.set(id, all);
    if (first !== undefined && language !== undefined && alt.trim()) all[language] ??= alt.trim();
  };
  for (const [language, values] of [[first, shared] as const, ...Object.entries(languages)])
    for (const { id, private: isPrivate, alt } of filesIn(fields, values))
      if (id && !isPrivate) add(id, language, alt);
  for (const [language, { image }] of Object.entries(seo))
    if (image) add(image[0], language, image[1]);
  if (!found.size) return [];
  return [(yield* Files).keep([...found].map(([id, alt]) => ({ id, alt })))];
});
