import { languageName } from "@repo/definition/values";
import i18next from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import * as z from "zod/mini";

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
  const baseOf = (tag: string) => tag.split("-")[0] ?? tag;
  return (tag: string) => {
    const isAlone = all.filter((other) => baseOf(other) === baseOf(tag)).length <= 1;
    const name = languageName(isAlone ? baseOf(tag) : tag, i18n.language);
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
  };
}

/** Shows Studio in this language, and the sign-in page of this browser from now on. */
export async function setLanguage(language: Language) {
  localStorage.setItem(storageKey, language);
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
    resources: {},
  });
}
