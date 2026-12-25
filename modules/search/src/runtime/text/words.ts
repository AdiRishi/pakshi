/** Accents and vowel signs that people leave out. In Hindi, only the dot below a letter is one. */
const optionalMarks =
  /(?<=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}])\p{M}+|[\u093c\u09bc\u0a3c\u0abc\u0b3c\u0cbc]/gu;

/** The words of a text, written the same way however people type them. Not every language has spaces. */
export function wordsOf(text: string, language: string): readonly string[] {
  const plain = text
    .normalize("NFKD")
    .replaceAll(optionalMarks, "")
    .normalize("NFC")
    .toLowerCase()
    // As in "l'eau", which people look for as "eau".
    .replaceAll(/['’]/gu, " ");
  return [...new Intl.Segmenter(language, { granularity: "word" }).segment(plain)].flatMap(
    ({ segment, isWordLike }) => (isWordLike ? [segment] : []),
  );
}
