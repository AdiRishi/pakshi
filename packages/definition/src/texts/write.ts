import { numberText } from "../values/amounts.ts";
import { moneyText } from "../values/currencies.ts";
import { languageName } from "../values/languages.ts";
import type { Reader, Said, Sentence, Value } from "./said.ts";
import { sentenceFor, type Text, type TextFile } from "./text.ts";

/** Every text that is loaded, by language and by its whole name. */
const known = new Map<string, Map<string, Text>>();

/** Makes the texts of a module readable by `write`. */
export function addTexts(id: string, languages: { readonly [language: string]: TextFile }) {
  for (const [language, texts] of Object.entries(languages)) {
    const all = known.get(language) ?? new Map<string, Text>();
    known.set(language, all);
    for (const [key, text] of Object.entries(texts)) all.set(`${id}.${key}`, text);
  }
}

/** What visitors read, in English and by its whole name. */
export const textsOfVisitors = (): TextFile =>
  Object.fromEntries([...(known.get("en") ?? [])].filter(([key]) => !key.includes(".staff.")));

/** The English sentence with this whole name, to find out early that one is missing. */
export const textNamed = (key: string) => known.get("en")?.get(key);

/** Who reads another language more easily than English, if a text isn't in their own. */
const nearest = new Map([["mfe", "fr"]]);

/** "en" of "en-GB". */
export const mainPart = (tag: string) => tag.split("-")[0]?.toLowerCase() ?? tag;
/** The languages to look in, the reader's own first. */
const languagesFor = (tag: string) => {
  const main = mainPart(tag);
  return [tag, main, nearest.get(main) ?? "en", "en"];
};

/** Whether this reader gets sentences in their language, from Pakshi or from the site. */
export const speaks = ({ tag, own }: Reader) =>
  [tag, mainPart(tag)].some((language) => known.has(language) || language in own);

export const directionOf = (tag: string) =>
  new Intl.Locale(tag).getTextInfo().direction === "rtl" ? "rtl" : "ltr";

const isSeveral = (said: Said): said is readonly Said[] => Array.isArray(said);

/** Puts what was said into the reader's language. */
export function write(said: Said, reader: Reader): string {
  if (isSeveral(said)) return said.map((one) => write(one, reader)).join(" ");
  if (!(said instanceof Object)) return said;
  if ("lines" in said) return said.lines.map((one) => write(one, reader)).join("\n");
  return writeSentence(said, reader);
}

/** A text as it stands in a file, with its places, and the language of that file. */
export function findText(key: string, reader: Reader) {
  for (const language of languagesFor(reader.tag)) {
    const text = reader.own[language]?.[key] ?? known.get(language)?.get(key);
    if (text !== undefined) return { text, language };
  }
  return undefined;
}

function writeSentence({ key, values = {} }: Sentence, reader: Reader) {
  const found = findText(key, reader);
  if (found) {
    const { text, language } = found;
    return fillIn(sentenceFor(text, Number(values.count ?? 0), language), values, reader, language);
  }
  // An earlier version may have saved it, and the text is gone since.
  console.error(`Pakshi has no text "${key}".`);
  return key;
}

/** Puts the values into a sentence that is in this language. */
export function fillIn(
  sentence: string,
  values: NonNullable<Sentence["values"]>,
  reader: Reader,
  language = reader.tag,
) {
  const isolate = directionOf(language) === "rtl" ? isolated : (value: string) => value;
  return sentence.replaceAll(/\{(\w+)\}/gu, (_, name: string) =>
    isolate(writeValue(values[name] ?? "", reader)),
  );
}

/** An English name or an amount keeps its own order between Arabic words. */
const isolated = (value: string) => `\u2068${value}\u2069`;

/** Enough for the smallest limit that a site sets. */
const mostDecimals = 20;

/** An amount, a day and the like are objects without a `key`. */
function writeValue(value: Value, reader: Reader): string {
  const { locale } = reader;
  if (!(value instanceof Object))
    return isNumber(value) ? numberText(value, locale, mostDecimals) : value;
  if ("minorUnits" in value) return moneyText(value.minorUnits, value.currency, locale);
  if ("day" in value)
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: value.timeZone }).format(
      value.day,
    );
  if ("moment" in value) {
    const { moment, timeZone } = value;
    const styles = { dateStyle: "long", timeStyle: "short", timeZone } as const;
    return new Intl.DateTimeFormat(locale, styles).format(moment);
  }
  if ("languages" in value)
    return listOf(
      value.languages.map((one) => languageName(one, locale)),
      locale,
    );
  const each = (all: readonly Said[]) => all.map((one) => write(one, reader));
  if ("all" in value) return listOf(each(value.all), locale);
  if ("oneOf" in value) return listOf(each(value.oneOf), locale, "disjunction");
  return write(value, reader);
}
const isNumber = (value: string | number): value is number => Number.isFinite(value);
const listOf = (
  texts: readonly string[],
  locale: string,
  type: Intl.ListFormatType = "conjunction",
) => new Intl.ListFormat(locale, { type }).format(texts);
