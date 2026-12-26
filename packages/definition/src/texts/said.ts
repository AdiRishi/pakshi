import type { Text } from "./text.ts";

/** What can stand in a sentence. Whoever reads it gets it in their language. */
export type Value =
  | Said
  | number
  /** An amount in the currency's smallest unit. */
  | { readonly minorUnits: number; readonly currency: string }
  /** A day, from a moment and the time zone of the business. */
  | { readonly day: number; readonly timeZone: string }
  /** The same with the time, for two that can be from one day. */
  | { readonly moment: number; readonly timeZone: string }
  /** Languages by their codes, as in "English and Hindi". */
  | { readonly languages: readonly string[] }
  /** Several, as in "a, b and c". */
  | { readonly all: readonly Said[] }
  /** One of several, as in "a, b or c". */
  | { readonly oneOf: readonly Said[] };

/** The name of a text with its values. It becomes a sentence where somebody reads it. */
export type Sentence = {
  readonly key: string;
  readonly values?: { readonly [name: string]: Value };
};

/**
 * What Pakshi says to somebody, before it is in any language. A plain text is a name that somebody
 * gave, or a sentence of the site's own. Several follow each other, or stand on a line each.
 */
export type Said = string | Sentence | readonly Said[] | { readonly lines: readonly Said[] };

/** What a site changed, by language and by the whole name of the text. */
export interface SiteTexts {
  readonly [language: string]: { readonly [key: string]: Text };
}

/** Whoever reads: their language, and the site's own sentences. */
export interface Reader {
  /** Such as "en-GB". */
  readonly tag: string;
  /** How to write numbers, amounts and dates for them. */
  readonly locale: string;
  readonly own: SiteTexts;
}
