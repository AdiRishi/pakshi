export const locales = ["en", "fr"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale = "en";

export function isLocale(value: string): value is Locale {
  return locales.some((locale) => locale === value);
}

export function preferredLocale(): Locale {
  return (
    navigator.languages.map((language) => language.slice(0, 2)).find(isLocale) ?? defaultLocale
  );
}
