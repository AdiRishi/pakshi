import { inEnglish, type Reader } from "@repo/definition/texts";
import { decimalsOf } from "@repo/definition/values";

import type { Document } from "../contract/index.ts";
import { rulesOf } from "../rules/countries.ts";
import { forVisitors } from "../texts/index.ts";

/** How a document writes its values for one reader. */
export function writing({ currency }: Pick<Document, "currency">, reader: Reader) {
  const { locale } = reader;
  const decimals = decimalsOf(currency);
  // Amounts below each other need the same number of decimals, also in rupees.
  const same = { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  const plain = new Intl.NumberFormat(locale, same);
  const whole = new Intl.NumberFormat(locale, { ...same, style: "currency", currency });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 4 });
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" });
  return {
    say: forVisitors.in(reader),
    /** Without the currency, for a column. */
    amount: (minorUnits: number) => plain.format(minorUnits / 10 ** decimals),
    money: (minorUnits: number) => whole.format(minorUnits / 10 ** decimals),
    percent: (ppm: number) => percent.format(ppm / 1_000_000),
    day: (day_: string) => day.format(new Date(`${day_}T00:00:00Z`)),
    count: (count: number) => count.toLocaleString(locale),
  };
}

/** What a document is called: for the reader, and in the words of the law if those are others. */
export function titlesOf({ kind, seller, registration }: Document, reader: Reader) {
  const { titles, titleInEnglish } = rulesOf(seller.place.country);
  // Only a business that is registered for the tax may write a tax invoice.
  const isPlain = kind === "invoice" && (seller.taxNumber === "" || registration === null);
  const title = forVisitors.said(`title.${isPlain ? "invoice" : titles[kind]}`);
  const theirs = forVisitors.in(reader)(`title.${isPlain ? "invoice" : titles[kind]}`);
  const english = inEnglish(title);
  return { title: theirs, asInLaw: titleInEnglish && theirs !== english ? english : null };
}

/** Such as "GSTIN 08AAPFR1234C1Z5". A number that begins with its name says it only once. */
export const withName = (name: string, number: string) =>
  number.toLowerCase().startsWith(name.toLowerCase()) ? number : `${name} ${number}`;
