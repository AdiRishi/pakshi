/** Accents and vowel signs that people leave out. In Hindi, only the dot below a letter is one. */
const optionalMarks =
  /(?<=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}])\p{M}+|[\u093c\u09bc\u0a3c\u0abc\u0b3c\u0cbc]/gu;

/** Letters that people without them on their keyboard write in another way. */
const typedAs = new Map(
  Object.entries({ œ: "oe", æ: "ae", ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" }),
);
const otherLetters = new RegExp(`[${[...typedAs.keys()].join("")}]`, "gu");

const simplify = (word: string) =>
  word
    .normalize("NFKD")
    .replaceAll(optionalMarks, "")
    .normalize("NFC")
    .toLowerCase()
    .replaceAll(otherLetters, (letter) => typedAs.get(letter) ?? letter);

/** The words of a text, written the same way however people type them. Not every language has spaces. */
export function wordsOf(text: string, language: string): readonly string[] {
  // An apostrophe as in "l'eau", which people look for as "eau".
  const separate = text.normalize("NFC").replaceAll(/['’]/gu, " ");
  const words = new Intl.Segmenter(language, { granularity: "word" }).segment(separate);
  // Afterwards, because the segmenter doesn't know Thai words whose letters were taken apart.
  return [...words].flatMap(({ segment, isWordLike }) => (isWordLike ? [simplify(segment)] : []));
}
