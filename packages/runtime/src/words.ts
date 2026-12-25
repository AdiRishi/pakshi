import * as Schema from "effect/Schema";

/** The languages in which Pakshi has texts of its own, on its pages and in Studio. */
export type TextLanguage = "en" | "fr";

/** The same sentence in each of them, for somebody who doesn't write code. */
export const Words = Schema.Struct({ en: Schema.String, fr: Schema.String });
export type Words = typeof Words.Type;
