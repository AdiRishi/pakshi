import { foldText } from "@repo/definition";

/** The words of a text, written the same way however people type them. Not every language has spaces. */
export function wordsOf(text: string, language: string): readonly string[] {
  // An apostrophe as in "l'eau", which people look for as "eau".
  const separate = text.normalize("NFC").replaceAll(/['’]/gu, " ");
  const words = new Intl.Segmenter(language, { granularity: "word" }).segment(separate);
  // Afterwards, because the segmenter doesn't know Thai words whose letters were taken apart.
  return [...words].flatMap(({ segment, isWordLike }) => (isWordLike ? [foldText(segment)] : []));
}
