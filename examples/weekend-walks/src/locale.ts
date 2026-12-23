export const locales = ["en", "fr"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale = "en";

export function isLocale(value: string): value is Locale {
  return locales.some((locale) => locale === value);
}
