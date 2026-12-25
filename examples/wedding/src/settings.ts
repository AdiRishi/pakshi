import { site } from "./site";
import type { Language } from "./wedding";
import { words } from "./words";

/** The words of the couple, or ours where they left the field empty. */
export async function readHome(language: Language) {
  const { seo, welcome, invitation } = await site.data.home.get({ language });
  const ours = words[language];
  return {
    welcome: welcome ?? ours.welcome,
    invitation: invitation ?? ours.email.invitation,
    seo: {
      ...seo,
      title: seo.title || ours.headline,
      description: seo.description || (welcome ?? ours.welcome),
    },
  };
}

export async function readSettings() {
  const { meeraPhone, replyUntil, photosFrom } = await site.data.settings.get({ language: "en" });
  return {
    meeraPhone,
    replyUntil: replyUntil ?? "2027-05-01",
    photosFrom: photosFrom ?? "2027-06-20",
  };
}

const locales = { en: "en-GB", pl: "pl-PL" } as const;

const format = (moment: Date, language: Language, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locales[language], { timeZone: "Europe/London", ...options }).format(
    moment,
  );

export const longDay = (day: string, language: Language) =>
  format(site.at(day, "12:00"), language, { dateStyle: "long" });

export const weekday = (moment: Date, language: Language) =>
  format(moment, language, { weekday: "long", day: "numeric", month: "long" });

export const clock = (moment: Date, language: Language) =>
  format(moment, language, { timeStyle: "short" });
