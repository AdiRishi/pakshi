import {
  divideWords,
  type FieldDefinition,
  fieldIn,
  hasOwnWords,
  isTranslated,
  isOptional,
} from "@repo/definition";
import { keyOf, needsValue, shapeProblems, type Stored, withoutUnfinished } from "@repo/fields";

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
    const cleaned = withoutUnfinished(
      { [name]: fieldIn(field, language) },
      { [key]: shared },
      stored,
    );
    return [key, cleaned[key] ?? null] as const;
  });
  return { ...stored, ...Object.fromEntries(parts) };
}

/**
 * The groups that have something missing in what nobody has published in this language. They read as
 * `null`, because a page that finds a group doesn't expect a gap in it.
 */
export const unfinishedGroups = ({ fields }: Collection, stored: Stored): readonly string[] =>
  [...fields.values()].flatMap(({ name, key, field }) => {
    if (field.kind !== "group") return [];
    const kept = stored[key] == null ? {} : { [key]: stored[key] };
    return shapeProblems({ [name]: field }, kept).length ? [name] : [];
  });

/** Whether staff still have to write something before a page finds it there. */
const isUnread = (field: FieldDefinition, isElsewhere: boolean): boolean =>
  field.kind === "group"
    ? !isOptional(field) &&
      Object.values(field.fields).some((inside) => isUnread(inside, isElsewhere))
    : needsValue(field) && (!isElsewhere || isTranslated(field));

/** The field that keeps a page from reading a single there, because it has no default either. */
export const missingIn = (collection: Collection, published: readonly string[], language: string) =>
  published.includes(language)
    ? undefined
    : [...collection.fields.values()].find(
        ({ name, field }) => isUnread(field, published.length > 0) && !showIfOf(collection, name),
      );
