import { divideWords, fieldIn, hasOwnWords, isTranslated } from "@repo/definition";
import { keyOf, needsValue, type Stored, withoutUnfinished } from "@repo/fields";

import { showIfOf } from "../conditions/tests.ts";
import type { Collection } from "../schema/layout.ts";

/** The fields of a single that have no value in a language in which nobody has published it. */
export const unknownIn = ({ fields }: Collection, isElsewhere: boolean) =>
  [...fields.values()].filter(({ field }) => !isElsewhere || isTranslated(field));

/**
 * What one language has online, for another one that has nothing: lists and groups without its words,
 * and without the items that need some.
 */
export function withoutWords({ fields }: Collection, stored: Stored, language: string): Stored {
  const parted = [...fields.values()].filter(({ field }) => hasOwnWords(field));
  const parts = parted.map(({ name, key, field }) => {
    const { shared } = divideWords(field, stored[key] ?? null, keyOf);
    const cleaned = withoutUnfinished({ [name]: fieldIn(field, language) }, { [key]: shared });
    return [key, cleaned[key] ?? null] as const;
  });
  return { ...stored, ...Object.fromEntries(parts) };
}

/** The field that keeps a page from reading a single there, because it has no default either. */
export const missingIn = (collection: Collection, published: readonly string[], language: string) =>
  published.includes(language)
    ? undefined
    : unknownIn(collection, published.length > 0).find(
        ({ name, field }) => needsValue(field) && !showIfOf(collection, name),
      );
