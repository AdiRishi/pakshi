import type { SiteDefinition } from "../site/site.ts";
import { ours } from "./choose.ts";
import { isForm, isPlural, placesIn, type Text, type TextFile } from "./text.ts";
import { mainPart } from "./write.ts";

type Site = Pick<SiteDefinition, "languages" | "texts">;

const fileOf = (language: string) => `src/texts/${language}.json`;
const allTexts = "node_modules/@pakshi/cli/texts.json";
const quoted = (names: Iterable<string>) => [...names].map((name) => `{${name}}`).join(", ");

/** The key that somebody may have meant, by how it ends. */
const like = (key: string, english: TextFile) => {
  const end = key.split(".").at(-1)?.toLowerCase();
  return Object.keys(english).find((one) => one.toLowerCase().endsWith(`.${end}`));
};

const isObject = (value: Text | TextFile | null | undefined) =>
  value instanceof Object && !Array.isArray(value);
const isSentence = (text: Text | undefined) => Object(text) instanceof String;
const isEmpty = (text: string) => !text.trim();

/** One and two can be words, as in "The last one!". */
const inWords = new Set(["zero", "one", "two"]);

function checkText(where: string, text: Text, english: Text): readonly string[] {
  if (!isPlural(text))
    return isSentence(text) ? checkSentence(where, text, english) : [`${where} isn't a sentence.`];
  const form = Object.keys(text).find((one) => !isForm(one));
  if (form !== undefined)
    return [`${where} has "${form}". Use zero, one, two, few, many and other.`];
  if (!isObject(text) || !Object.values(text).every(isSentence) || !isSentence(text.other))
    return [`${where} needs a sentence for each form, and one for "other".`];
  if (!placesIn(english).has("count")) return [`${where} counts nothing. Write one sentence.`];
  return Object.entries(text).flatMap(([name, sentence]) =>
    checkSentence(`${where}, ${name},`, sentence, english, inWords.has(name)),
  );
}

/** A buyer has to read every amount, day and link that the English sentence has. */
function checkSentence(where: string, text: string, english: Text, isInWords = false) {
  if (isEmpty(text)) return [`${where} is empty. Without this line, Pakshi says it itself.`];
  const allowed = placesIn(english);
  const has = placesIn(text);
  const unknown = has.difference(allowed);
  if (unknown.size) {
    const have = allowed.size ? `It has ${quoted(allowed)}.` : "It has no values.";
    return [`${where} has ${quoted(unknown)}, which nothing fills in. ${have}`];
  }
  const missing = allowed.difference(has);
  if (isInWords) missing.delete("count");
  return missing.size ? [`${where} leaves out ${quoted(missing)}.`] : [];
}

const isOf = (languages: readonly string[], language: string) =>
  languages.some((one) => one === language || mainPart(one) === language);

/**
 * One line for each mistake in the site's own files of texts, with what to do about it. `english` are
 * all texts of Pakshi that visitors read. What stands in a JSON file can be anything, whatever its
 * type here says.
 */
export const checkTexts = ({ languages, texts = {} }: Site, english: TextFile): readonly string[] =>
  Object.entries(texts).flatMap(([language, own]) => {
    if (!isOf(languages, language))
      return [
        `${fileOf(language)} is for a language that the site doesn't have. Add "${language}" to languages in src/site.ts, or remove the file.`,
      ];
    if (!isObject(own))
      return [`${fileOf(language)} must be an object, such as { "accounts.signIn": "Come in" }.`];
    return Object.entries(own).flatMap(([key, text]) => {
      const where = `${fileOf(language)}: "${key}"`;
      const original = english[key];
      if (original !== undefined) return checkText(where, text, original);
      const meant = like(key, english);
      return [
        `${where} isn't a text of Pakshi.${meant === undefined ? "" : ` Did you mean "${meant}"?`} All of them are in ${allTexts}.`,
      ];
    });
  });

type Features = Pick<SiteDefinition, "accounts" | "payments" | "shop" | "email">;

function usedBy(site: Features, key: string) {
  if (key === "data.refused.cannotPay") return site.payments !== undefined;
  if (key.startsWith("data.account.") || key === "data.refused.signIn")
    return site.accounts !== undefined;
  const [part] = key.split(".", 1);
  switch (part) {
    case "accounts":
    case "shop":
    case "email":
      return site[part] !== undefined;
    case "payments":
    case "invoices":
      return site.payments !== undefined;
    default:
      return true;
  }
}

/** One line for each language in which visitors get some of Pakshi's texts in English. */
export const untranslatedTexts = (site: Site & Features, english: TextFile) => {
  const { languages, texts = {} } = site;
  const used = Object.keys(english).filter((key) => usedBy(site, key));
  return languages.flatMap((language) => {
    const main = mainPart(language);
    if (ours.includes(main)) return [];
    const missing = used.filter(
      (key) => (texts[language]?.[key] ?? texts[main]?.[key]) === undefined,
    );
    if (!missing.length) return [];
    const which = missing.length > 5 ? `${missing.length} texts` : missing.join(", ");
    return [
      `Pakshi has no texts in "${main}", so visitors read some in English. Write ${which} into ${fileOf(main)}. All of them are in ${allTexts}.`,
    ];
  });
};
