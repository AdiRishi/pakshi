import { useTranslation } from "react-i18next";

/** Gives a function that names a country, such as "France". */
export function useCountryName() {
  const { i18n } = useTranslation();
  const names = new Intl.DisplayNames([i18n.language], { type: "region" });
  return (country: string) => names.of(country) ?? country;
}
