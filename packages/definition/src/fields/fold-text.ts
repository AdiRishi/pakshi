/** Keep vowel signs in Arabic and Indic scripts. The dot below a Hindi letter is optional. */
const optionalMarks =
  /(?<=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Hebrew}])\p{M}+|[\u093c\u09bc\u0a3c\u0abc\u0b3c\u0cbc]/gu;

/** Letters that people without them on their keyboard write in another way. */
const typedAs = new Map(
  Object.entries({ œ: "oe", æ: "ae", ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" }),
);
const otherLetters = new RegExp(`[${[...typedAs.keys()].join("")}]`, "gu");

export const foldText = (word: string) =>
  word
    .normalize("NFKD")
    .replaceAll(optionalMarks, "")
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("ς", "σ")
    .replaceAll(otherLetters, (letter) => typedAs.get(letter) ?? letter);
