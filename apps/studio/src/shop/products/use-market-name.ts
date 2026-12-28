import { useWords } from "../../i18n/words.ts";
import { useCountryName } from "../countries.ts";
import { words } from "./availability-words.ts";
import type { Market } from "./availability.ts";

/** The usual market has no name of its own, so it goes by the countries that it serves if they are few. */
export function useMarketName() {
  const countryName = useCountryName();
  const text = useWords(words);
  return ({ id, name, countries }: Market) => {
    if (id !== "default") return name;
    return countries.length <= mostNamed ? countries.map(countryName).join(", ") : text.usualMarket;
  };
}

const mostNamed = 3;
