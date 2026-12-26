import { useUi } from "@repo/ui";

/**
 * The words of a page, which stand beside it. English says which there are, and TypeScript finds what
 * is missing in French. A sentence with a number or a name in it is a function.
 */
export const inLanguages = <Words>(words: { readonly en: Words; readonly fr: NoInfer<Words> }) =>
  words;

/** Those of the language that this person reads. */
export const useWords = <Words>(words: { readonly en: Words; readonly fr: Words }) =>
  useUi().language.startsWith("fr") ? words.fr : words.en;

/** "de Paul" and "d'Anaïs". */
export const de = (name: string) =>
  /^[aàâeéèêëhiîïoôuùûü]/iu.test(name) ? `d'${name}` : `de ${name}`;
