import { useTranslation } from "react-i18next";

import { Language } from "./index.ts";

/**
 * The words of a page, which stand beside it. English says which there are, and TypeScript finds what
 * is missing in French. A sentence with a number or a name in it is a function.
 */
export const inLanguages = <Words>(words: { readonly en: Words; readonly fr: NoInfer<Words> }) =>
  words;

/** Those of the language that Studio is shown in. */
export function useWords<Words>(words: Readonly<Record<Language, Words>>) {
  const { i18n } = useTranslation();
  return words[Language.parse(i18n.language)];
}
