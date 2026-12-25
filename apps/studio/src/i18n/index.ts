import i18next from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import * as z from "zod/mini";

import type { pages } from "./en/pages.ts";
import type { shop } from "./en/shop.ts";
import type { start } from "./en/start.ts";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "studio";
    resources: {
      /** For the parts that load at once, which have nothing else. */
      start: typeof start;
      studio: typeof start & typeof pages & typeof shop;
    };
  }
}

export const languages = { en: "English", fr: "Français" };
export const Language = z.enum(["en", "fr"]);
export type Language = z.infer<typeof Language>;

const storageKey = "pakshi.studio.language";

function preferred(): Language {
  const stored = Language.safeParse(localStorage.getItem(storageKey));
  if (stored.success) return stored.data;
  for (const tag of navigator.languages) {
    const language = Language.safeParse(tag.split("-")[0]);
    if (language.success) return language.data;
  }
  return "en";
}

const startTexts = {
  en: async () => (await import("./en/start.ts")).start,
  fr: async () => (await import("./fr/start.ts")).start,
};
const pageTexts = {
  en: async () => ({
    ...(await import("./en/pages.ts")).pages,
    ...(await import("./en/shop.ts")).shop,
  }),
  fr: async () => ({
    ...(await import("./fr/pages.ts")).pages,
    ...(await import("./fr/shop.ts")).shop,
  }),
};

async function load(language: Language) {
  if (i18next.hasResourceBundle(language, "studio")) return;
  const [start, pages] = await Promise.all([startTexts[language](), pageTexts[language]()]);
  i18next.addResourceBundle(language, "start", start);
  i18next.addResourceBundle(language, "studio", { ...start, ...pages });
}

/** Everything that isn't there from the start needs these before it shows. */
export const loadPageTexts = () => load(Language.parse(i18next.language));

/** Keeps the formats of a region, such as British dates, when the browser's region fits the language. */
export function useLocale() {
  const { i18n } = useTranslation();
  return navigator.languages.find((tag) => tag.split("-")[0] === i18n.language) ?? i18n.language;
}

/**
 * Names a language in the one that Studio is shown in. "British English" is only worth saying on a
 * site that has another English as well.
 */
export function useLanguageName(all: readonly string[]) {
  const { i18n } = useTranslation();
  const names = new Intl.DisplayNames([i18n.language], { type: "language" });
  const baseOf = (tag: string) => tag.split("-")[0] ?? tag;
  return (tag: string) => {
    const isAlone = all.filter((other) => baseOf(other) === baseOf(tag)).length <= 1;
    const name = names.of(isAlone ? baseOf(tag) : tag) ?? tag;
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
  };
}

/** Shows Studio in this language, and the sign-in page of this browser from now on. */
export async function setLanguage(language: Language) {
  localStorage.setItem(storageKey, language);
  await load(language);
  await i18next.changeLanguage(language);
}

export async function startTranslations() {
  const language = preferred();
  i18next.on("languageChanged", (next) => {
    document.documentElement.lang = next;
  });
  await i18next.use(initReactI18next).init({
    lng: language,
    fallbackLng: false,
    defaultNS: "studio",
    ns: ["start", "studio"],
    resources: { [language]: { start: await startTexts[language]() } },
    interpolation: { escapeValue: false },
  });
}
