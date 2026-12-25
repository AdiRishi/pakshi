import i18next from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import * as z from "zod/mini";

import type { en } from "./en.ts";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "studio";
    resources: { studio: typeof en };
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

const texts = {
  en: async () => (await import("./en.ts")).en,
  fr: async () => (await import("./fr.ts")).fr,
};

async function load(language: Language) {
  if (!i18next.hasResourceBundle(language, "studio"))
    i18next.addResourceBundle(language, "studio", await texts[language]());
}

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
    ns: ["studio"],
    resources: { [language]: { studio: await texts[language]() } },
    interpolation: { escapeValue: false },
  });
}
