import { filesIn, namedFiles } from "@repo/fields";
import { Files } from "@repo/files";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { type Collection, fieldsOf } from "../schema/layout.ts";
import type { Draft, EntryName } from "./draft.ts";

/** The files that a draft or a version names, in any language and for any release. */
export const filesOfDraft = ({ shared, languages, seo }: Draft) => {
  const pictures = Object.values(seo).flatMap(({ image }) => (image ? [image[0]] : []));
  const values = [shared, ...Object.values(languages)].flatMap(namedFiles);
  return [...new Set([...values, ...pictures])];
};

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
