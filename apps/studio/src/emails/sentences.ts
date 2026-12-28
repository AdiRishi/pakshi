import { directionOf } from "@repo/definition/texts";

import type { OpenedEmail } from "./data.ts";

type InOneLanguage = OpenedEmail["languages"][number];
export type Place = OpenedEmail["places"][number];
export type Sentences = Readonly<Record<Place, string>>;
/** Where a form keeps one place in one language, so that each is saved by itself. */
export type Spot = `${string}/${Place}`;
export const spotOf = (language: string, place: Place): Spot => `${language}/${place}`;
type Values = OpenedEmail["values"];

/** A label must point back to just one value when the editor saves the text. */
export function withDistinctLabels(email: OpenedEmail): OpenedEmail {
  const { values } = email;
  if (new Set(values.map(({ label }) => label)).size === values.length) return email;
  return { ...email, values: values.map(({ name }) => ({ name, label: name })) };
}

const swap = (text: string, names: ReadonlyMap<string, string>) =>
  text.replaceAll(/\{([^{}]*)\}/gu, (whole, name: string) => names.get(name) ?? whole);

export const inEveryPlace = (sentence: (place: Place) => string): Sentences => ({
  subject: sentence("subject"),
  heading: sentence("heading"),
  opening: sentence("opening"),
  note: sentence("note"),
  button: sentence("button"),
});

/**
 * A value as people see it in a text, such as "{Number of the order}". Signs that nobody sees keep its
 * braces around it in an Arabic sentence.
 */
export const shownValue = (label: string, language: string) =>
  directionOf(language) === "rtl" ? `\u2068{${label}}\u2069` : `{${label}}`;

/** One text with the names of its values as people see them. */
export const shownIn = (text = "", values: Values, language: string) =>
  swap(text, new Map(values.map(({ name, label }) => [name, shownValue(label, language)])));

const forPeople = (texts: InOneLanguage["texts"], values: Values, language: string) =>
  inEveryPlace((place) => shownIn(texts[place], values, language));

export const forEmail = (sentence: string, values: Values) =>
  swap(
    sentence.replaceAll(/[\u2068\u2069]/gu, ""),
    new Map(values.map(({ name, label }) => [label, `{${name}}`])),
  );

/** What the Runtime needs to show it or to send it, also before anybody has saved. */
export const draftOf = (
  { id, places, values }: OpenedEmail,
  language: string,
  sentences: Sentences,
) => ({
  id,
  language,
  ...(places.length > 0 && {
    texts: Object.fromEntries(places.map((place) => [place, forEmail(sentences[place], values)])),
  }),
});

export const pakshisSentences = ({ pakshis, language }: InOneLanguage, values: Values) =>
  forPeople(pakshis, values, language);

/** What the email says now: the words of the staff, and those of Pakshi where staff have none. */
export const sentencesNow = ({ pakshis, texts, language }: InOneLanguage, values: Values) =>
  forPeople({ ...pakshis, ...texts }, values, language);

/**
 * Whether the reader gets an address in it as plain text. Only one of the site itself becomes a link,
 * and not if a value stands in it.
 */
export const hasPlainAddress = (sentence: string, home: string) =>
  (sentence.match(/https?:\/\/[^\s<>"]+/gu) ?? []).some(
    (address) => /[{}\u2068]/u.test(address) || URL.parse(address)?.origin !== home,
  );
