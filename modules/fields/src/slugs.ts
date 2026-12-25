/** Makes the readable part of an address. Letters of every alphabet stay. */
export const toSlug = (text: string) =>
  Array.from(text)
    .slice(0, 80)
    .join("")
    .normalize("NFD")
    // Only the accents of Latin letters. In Hindi, marks are vowels.
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replaceAll(/['’]/gu, "")
    .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
