import type { Language } from "./languages";
import { timeZone } from "./site";

const locales = { fr: "fr-FR", en: "en-GB" } as const;

/** Readers in London and Melbourne see the time of Port Louis, which the page names. */
const format = (date: Date, language: Language, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locales[language], { ...options, timeZone }).format(date);

export const formatDay = (date: Date, language: Language) =>
  format(date, language, { dateStyle: "long" });

export const formatWeekday = (date: Date, language: Language) =>
  format(date, language, { dateStyle: "full" });

export const formatTime = (date: Date, language: Language) =>
  format(date, language, { timeStyle: "short" });
