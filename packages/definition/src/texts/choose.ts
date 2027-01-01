import type { SiteDefinition } from "../site/site.ts";
import { languageInAddress } from "./address.ts";
import type { Reader, Said } from "./said.ts";
import { mainPart, speaks, write } from "./write.ts";

/** The languages that Pakshi has for visitors. */
export const ours: readonly [string, ...string[]] = ["en", "fr", "hi", "mfe", "ar"];

/** What the browser asks for, the most wanted first. */
const wantedIn = (acceptLanguage: string) =>
  acceptLanguage
    .split(",")
    .flatMap((range) => {
      const [tag = "", ...parameters] = range.split(";").map((part) => part.trim());
      const quality = Number(parameters.find((part) => part.startsWith("q="))?.slice(2) ?? 1);
      return tag && quality > 0 ? [{ tag: tag.toLowerCase(), quality }] : [];
    })
    .toSorted((one, other) => other.quality - one.quality)
    .map(({ tag }) => tag);

type Site = Pick<SiteDefinition, "languages" | "texts">;

/** A Worker knows no dates in Kreol and would write them in English. */
const localeOf = (tag: string) =>
  mainPart(tag) === "mfe" && !Intl.DateTimeFormat.supportedLocalesOf(tag).length ? "fr-MU" : tag;

/** Somebody who reads this language, with what the site changed. */
export const readerOf = (tag: string, { texts = {} }: Pick<Site, "texts">): Reader => ({
  tag,
  locale: localeOf(tag),
  own: texts,
});

/** For whoever writes code or reads a log. */
export const inEnglish = (said: Said) => write(said, readerOf("en", {}));

/** The one of these languages that somebody reads, or the first. */
export function pickLanguage(acceptLanguage: string, offered: readonly [string, ...string[]]) {
  for (const wanted of wantedIn(acceptLanguage)) {
    const found =
      offered.find((tag) => tag.toLowerCase() === wanted) ??
      offered.find((tag) => mainPart(tag) === mainPart(wanted));
    if (found) return found;
  }
  return offered[0];
}

/** How a page of the site writes its numbers, also in a language that Pakshi has no sentences in. */
export const localeOfPage = (
  acceptLanguage: string,
  { languages }: Pick<SiteDefinition, "languages">,
) => localeOf(pickLanguage(acceptLanguage, languages));

/**
 * The language of the visitor among those of the site that somebody has texts in. If nobody has any,
 * the page follows the site all the same, with its sentences in English.
 */
export function chooseLanguage(acceptLanguage: string, site: Site): Reader {
  const [first, ...others] = site.languages.filter((tag) => speaks(readerOf(tag, site)));
  return readerOf(
    pickLanguage(acceptLanguage, first === undefined ? site.languages : [first, ...others]),
    site,
  );
}

/** The one of a page: the language in its address, or else that of the visitor. */
export const languageOfPage = (
  page: Pick<URL, "pathname" | "search">,
  acceptLanguage: string | null,
  site: Site,
) => chooseLanguage(languageInAddress(page, site.languages) ?? acceptLanguage ?? "", site);
