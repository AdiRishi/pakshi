import { site } from "./site";
import { timeZone, type Language } from "./wedding";

const locales = { en: "en-GB", pl: "pl-PL" } as const;

const format = (moment: Date, language: Language, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locales[language], { timeZone, ...options }).format(moment);

export const longDay = (day: string, language: Language) =>
  format(site.at(day, "12:00"), language, { dateStyle: "long" });

export const weekday = (moment: Date, language: Language) =>
  format(moment, language, { weekday: "long", day: "numeric", month: "long" });

export const clock = (moment: Date, language: Language) =>
  format(moment, language, { timeStyle: "short" });
