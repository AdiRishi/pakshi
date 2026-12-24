import type { Label } from "@pakshi/staff";
import i18next from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import { z } from "zod/mini";

import { en } from "./en.ts";
import { fr } from "./fr.ts";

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

/** Keeps regional formats, such as British dates, when the browser's region fits the language. */
export function useLocale() {
  const { i18n } = useTranslation();
  return navigator.languages.find((tag) => tag.split("-")[0] === i18n.language) ?? i18n.language;
}

/** Picks the reader's language. Whoever shows it also uses translations, so it follows a change. */
export function readLabel(label: Label): string {
  if (!(label instanceof Object)) return label;
  return label[i18next.language] ?? label.en;
}

/** Names a language of the site in the language Studio is shown in. */
export function useLanguageName() {
  const { i18n } = useTranslation();
  const names = new Intl.DisplayNames([i18n.language], { type: "language" });
  return (locale: string) => names.of(locale) ?? locale;
}

export async function setLanguage(language: Language) {
  localStorage.setItem(storageKey, language);
  await i18next.changeLanguage(language);
}

export async function startTranslations() {
  i18next.on("languageChanged", (language) => {
    document.documentElement.lang = language;
  });
  await i18next.use(initReactI18next).init({
    lng: preferred(),
    fallbackLng: "en",
    defaultNS: "studio",
    resources: { en: { studio: en }, fr: { studio: fr } },
    interpolation: { escapeValue: false },
  });
}
