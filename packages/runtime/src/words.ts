/** The languages in which Pakshi has texts of its own, on its pages and in Studio. */
export type TextLanguage = "en" | "fr";

/** The same sentence in each of them, for somebody who doesn't write code. */
export type Words = Readonly<Record<TextLanguage, string>>;
