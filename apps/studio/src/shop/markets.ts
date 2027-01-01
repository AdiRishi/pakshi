import type { Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useCountryName } from "./countries.ts";
import { words } from "./pricing/words.ts";

type Market = Answer<"pricing.markets">[number] | Answer<"pricing.readiness">[number];

/** The one that a shop has from the start. An address leaves it out. */
export const usualMarket = "default";
export const inMarket = ({ id }: Pick<Market, "id">) => (id === usualMarket ? {} : { market: id });

const mostNamed = 3;

/** The usual market has no name of its own, so it goes by the countries that it serves. */
export function useMainMarketName() {
  const text = useWords(words);
  const countryName = useCountryName();
  return (countries: Market["countries"]) =>
    !countries.length || countries.length > mostNamed
      ? text.usualMarket
      : countries.map((one) => countryName(typeof one === "string" ? one : one.country)).join(", ");
}

export function useMarketName() {
  const mainMarketName = useMainMarketName();
  return ({ id, name, countries }: Pick<Market, "id" | "name" | "countries">) =>
    id === usualMarket ? mainMarketName(countries) : name;
}
