import { useWords } from "../../i18n/words.ts";
import { useCountryName } from "../countries.ts";
import type { Market } from "./data.ts";
import { words } from "./words.ts";

const mostNamed = 3;

/** The default market has no name of its own, so it goes by the countries that it serves. */
export function useMarketName() {
  const text = useWords(words);
  const countryName = useCountryName();
  return ({ id, name, countries }: Pick<Market, "id" | "name" | "countries">) => {
    if (id !== "default") return name;
    return countries.length > mostNamed
      ? text.usualMarket
      : countries.map(({ country }) => countryName(country)).join(", ");
  };
}
