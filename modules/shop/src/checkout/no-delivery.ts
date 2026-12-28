import type { Reader, Said } from "@repo/definition/texts";

import { forVisitors } from "../texts/index.ts";
import type { Quote } from "./quote.ts";

export const nameOfCountry = (country: string, { locale }: Reader) =>
  new Intl.DisplayNames(locale, { type: "region" }).of(country) ?? country;

/** Why nobody can bring an order to its buyer, who may still collect it. `null` if somebody can. */
export function whyNone({ deliveries, notTaken, isTooMuch, asksForPlace, goesToCountry }: Quote) {
  if (deliveries.some(({ collects }) => !collects)) return null;
  if (asksForPlace) return "say_where";
  if (notTaken.length) return "not_taken";
  if (isTooMuch) return "too_much";
  return goesToCountry ? "not_there" : "not_in_country";
}

/** Says it to the buyer. */
export function sayNone(quote: Quote, reader: Reader): Said {
  const { said } = forVisitors;
  if (quote.missingTax) return said("missingTax");
  if (quote.pending.length) return said("missingPostage");
  switch (whyNone(quote)) {
    case "not_taken":
      return said("notTaken", { things: { all: quote.notTaken } });
    case "too_much":
      return said("tooMuch");
    case "say_where":
      return said("placeFirst");
    case "not_there":
      return said("noneHere");
    default:
      return said("none", { country: nameOfCountry(quote.country, reader) });
  }
}
