import type { Place } from "@repo/addresses";
import { rulesOf } from "@repo/invoices/rules";

import type { Invoice } from "./data.ts";

type Buyer = Invoice["document"]["buyer"];
type CompanyBuyer = Extract<Buyer, { kind: "business" }>;

interface Registered {
  readonly place: Place;
  /** By their names, such as "VAT". */
  readonly numbers: Readonly<Record<string, string>>;
}

/** A company as staff edit it. */
export interface Company {
  readonly name: string;
  readonly country: string;
  /** By country, so that choosing a wrong one for a moment loses nothing of the right one. */
  readonly registered: Readonly<Record<string, Registered>>;
}

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };

export const registeredIn = ({ country, registered }: Company): Registered =>
  registered[country] ?? { place: { ...nowhere, country }, numbers: {} };

export function companyOf(buyer: Buyer, supplyCountry: string): Company {
  if (buyer.kind === "individual")
    return { name: "", country: buyer.place?.country || supplyCountry, registered: {} };
  const { name, place, taxNumber, otherNumbers } = buyer;
  const saved = taxNumber ? [taxNumber, ...otherNumbers] : otherNumbers;
  const numbers = Object.fromEntries(saved.map((one) => [one.name, one.number]));
  return { name, country: place.country, registered: { [place.country]: { place, numbers } } };
}

/** The numbers that its country has, and then whatever else stands on the invoice already. */
export function numbersOf(company: Company) {
  const { taxNumber, otherNumbers } = rulesOf(company.country);
  const { numbers } = registeredIn(company);
  const known = [
    // Only a seller needs the number for the tax.
    { name: taxNumber.name, example: taxNumber.example, isNeeded: false, isKnown: true },
    ...otherNumbers.map(({ name, example, isNeeded = false }) => ({
      name,
      example,
      isNeeded,
      isKnown: true,
    })),
  ];
  const others = Object.keys(numbers)
    .filter((name) => !known.some((one) => one.name === name))
    .map((name) => ({ name, example: null, isNeeded: false, isKnown: false }));
  return [...known, ...others].map((one) => ({ ...one, number: numbers[one.name] ?? "" }));
}

export function buyerOf(company: Company): CompanyBuyer {
  const taxName = rulesOf(company.country).taxNumber.name;
  const given = numbersOf(company).flatMap(({ name, number }) =>
    number.trim() ? [{ name, number: number.trim() }] : [],
  );
  return {
    kind: "business",
    name: company.name.trim(),
    place: registeredIn(company).place,
    taxNumber: given.find(({ name }) => name === taxName) ?? null,
    otherNumbers: given.filter(({ name }) => name !== taxName),
  };
}

/** What the server would refuse about a number. */
export function mistakeIn(
  { name, number, isNeeded, isKnown }: ReturnType<typeof numbersOf>[number],
  { country, region }: Place,
) {
  const bare = number.replaceAll(/\s/gu, "");
  if (!bare) return isNeeded ? "missing" : undefined;
  if (!isKnown) return "unknown";
  const { name: taxName, pattern, regionOf } = rulesOf(country).taxNumber;
  if (name !== taxName) return undefined;
  if (pattern && !pattern.test(bare)) return "wrong";
  return regionOf && regionOf(bare) !== region ? "elsewhere" : undefined;
}
