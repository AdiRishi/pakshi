import { fieldIn, isTranslated } from "@repo/definition";
import { keyOf, type Stored, storedOr, type StoredValue, withoutDropped } from "@repo/fields";

import { fieldsOf, type Collection } from "../schema/layout.ts";
import type { Draft } from "./draft.ts";

/**
 * The values of an entry in one language. A field that became translated has its old value in the
 * first language, and one that no longer is keeps the text of the first language.
 */
export function valuesIn(
  { definition }: Collection,
  { shared, languages }: Draft,
  language: string,
  first: string,
): Stored {
  const values = Object.entries(fieldsOf(definition)).map(
    ([name, field]): [string, StoredValue] => {
      const key = keyOf(name, field);
      const own = languages[isTranslated(field) ? language : first] ?? {};
      // A value that staff cleared is there, as `null`. Only one that nobody wrote isn't.
      const known = isTranslated(field)
        ? key in own || language !== first
          ? own
          : shared
        : key in shared
          ? shared
          : own;
      return [key, known[key] ?? storedOr(name, fieldIn(field, language), {})];
    },
  );
  return Object.fromEntries(values);
}

/**
 * Adds what staff changed in one language. A value has one place: when its field gets languages or
 * loses them, the next change moves it, so that the old one can't come back.
 */
export function withChanges(
  { definition }: Collection,
  { shared, languages, seo }: Draft,
  changed: Stored,
  { language, first }: { readonly language: string; readonly first: string },
): Draft {
  const translated = new Set(
    Object.entries(fieldsOf(definition)).flatMap(([name, field]) =>
      isTranslated(field) ? [keyOf(name, field)] : [],
    ),
  );
  const pick = (stored: Stored, keep: (key: string) => boolean): Stored =>
    Object.fromEntries(Object.entries(stored).filter(([key]) => keep(key)));
  const isShared = (key: string) => key in changed && !translated.has(key);
  const isMoved = (key: string) => key in changed && translated.has(key) && language === first;
  const others = Object.entries(languages).map(([one, stored]) => [
    one,
    pick(stored, (key) => !isShared(key)),
  ]);
  const own = languages[language] ?? {};
  const kept = withoutDropped(fieldsOf(definition), shared);
  return {
    shared: { ...pick(kept, (key) => !isMoved(key)), ...pick(changed, isShared) },
    languages: {
      ...Object.fromEntries(others),
      [language]: {
        ...pick(own, (key) => !isShared(key)),
        ...pick(changed, (key) => translated.has(key)),
      },
    },
    seo,
  };
}
