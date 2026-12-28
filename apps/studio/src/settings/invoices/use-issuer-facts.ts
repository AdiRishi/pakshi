import { useFormat, useUi } from "@repo/ui";

import { placeLines } from "../../format/place.ts";
import { useWords } from "../../i18n/words.ts";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import type { Collects, IssuerForm } from "./data.ts";
import { words } from "./words.ts";

export type IssuerFact = readonly [label: string, value: string];

/** Gives a function that says the details of an issuer in words, to read them and to compare two versions. */
export function useIssuerFacts() {
  const text = useWords(words);
  const { language } = useUi();
  const { money } = useFormat();
  const { shop } = useSite();
  const countryName = useCountryName();
  const list = new Intl.ListFormat(language);
  const month = new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" });

  const nameOf = (place: string) => {
    const [country = "", region] = place.split("-");
    return region ? `${region}, ${countryName(country)}` : countryName(country);
  };
  const collectsIn = ({ place, ratesOf, goodsUpTo, taxNumber }: Collects) => {
    const more = [
      place.startsWith(ratesOf.country) ? "" : text.ownRates(countryName(ratesOf.country)),
      goodsUpTo === null || !shop ? "" : text.upTo(money(goodsUpTo, shop.currency)),
      taxNumber ?? "",
    ].filter(Boolean);
    return more.length ? `${nameOf(place)} (${more.join(", ")})` : nameOf(place);
  };

  return (issuer: IssuerForm) => ({
    identity: [
      [text.legalName, issuer.legalName],
      [text.legalForm, issuer.legalForm],
      [text.address, placeLines(issuer.place, countryName).join(", ")],
      [issuer.taxNumberName || text.taxNumber, issuer.taxNumber || text.noTaxNumber],
      ...issuer.otherNumbers.map(({ name, number }): IssuerFact => [name, number]),
      [text.footer, issuer.footer],
    ] satisfies IssuerFact[],
    numbers: [
      [text.invoiceFormat, issuer.invoiceFormat],
      [text.creditFormat, issuer.creditFormat],
      [text.width, String(issuer.width)],
      [text.yearStarts, month.format(Date.UTC(2026, issuer.yearStarts - 1, 1))],
      [text.timeZone, issuer.timeZone],
    ] satisfies IssuerFact[],
    rest: [
      [text.collects, list.format(issuer.collects.map(collectsIn)) || text.collectsNowhere],
      [text.keepsFor, text.yearCount(issuer.keepsFor)],
      [text.paymentsToo, issuer.isMain ? text.yes : text.no],
    ] satisfies IssuerFact[],
  });
}

export interface Change {
  readonly label: string;
  /** Empty if it had none. */
  readonly before: string;
  readonly after: string;
}

/** What is different, by its label. */
export function changesBetween(
  before: readonly IssuerFact[],
  after: readonly IssuerFact[],
): readonly Change[] {
  const [was, is] = [new Map(before), new Map(after)];
  return [...new Set([...was.keys(), ...is.keys()])].flatMap((label) => {
    const change = { label, before: was.get(label) ?? "", after: is.get(label) ?? "" };
    return change.before === change.after ? [] : [change];
  });
}
