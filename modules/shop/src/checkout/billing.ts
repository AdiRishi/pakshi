import type { PlaceForm, PlacePart } from "@repo/addresses";
import { type checkBusinessBuyer, rulesOf } from "@repo/invoices/rules";
import { textIn } from "@repo/pages";

import type { SayToBuyers } from "../texts/index.ts";
import type { Answers } from "./pay.ts";

/** What each part of the billing address is called in the form. */
export const billingPlace = {
  line1: "billingLine1",
  line2: "billingLine2",
  city: "billingCity",
  region: "billingRegion",
  postcode: "billingPostcode",
} as const satisfies Record<PlacePart, string>;

type NumberField = `billingNumber${number}`;
type BillingField = "companyName" | (typeof billingPlace)[PlacePart] | NumberField;

/** What is wrong with a company, by the field where the page says it. */
export type BillingMistakes = {
  readonly [Name in Exclude<BillingField, NumberField>]?: string;
} & { readonly [Name in NumberField]: string };

/** The name of the hidden field with the country whose company fields a page has. Empty for none. */
export const billingFieldsOf = "billingFieldsOf";

/** The registrations that a company can give in its country. */
export function numbersOf(country: string) {
  const { taxNumber, otherNumbers } = rulesOf(country);
  const { name, example } = taxNumber;
  // Only a seller needs the number for the tax.
  return [{ name, example, isNeeded: false }, ...otherNumbers].map((one, at) => ({
    ...one,
    field: `billingNumber${at}` as const,
  }));
}

/** Nobody types more than this into one field. */
export const longest = 200;

/**
 * The company as somebody typed it, `null` if they buy for themselves, and `undefined` if the page
 * didn't ask. A state, a postcode and a registration count only for the country they were asked for.
 */
export function billingIn(form: FormData): Answers["billing"] | undefined {
  if (!form.has(billingFieldsOf)) return undefined;
  if (!form.has("forCompany")) return null;
  const read = (name: BillingField) => textIn(form, name).trim().slice(0, longest);
  const country = textIn(form, "billingCountry");
  const isSame = textIn(form, billingFieldsOf) === country;
  const numbers = numbersOf(country).flatMap(({ name, field }) => {
    const number = isSame ? read(field) : "";
    return number ? [{ name, number }] : [];
  });
  const taxName = rulesOf(country).taxNumber.name;
  return {
    kind: "business",
    name: read("companyName"),
    place: {
      country,
      line1: read(billingPlace.line1),
      line2: read(billingPlace.line2),
      city: read(billingPlace.city),
      region: isSame ? read(billingPlace.region) : "",
      postcode: isSame ? read(billingPlace.postcode) : "",
    },
    taxNumber: numbers.find(({ name }) => name === taxName) ?? null,
    otherNumbers: numbers.filter(({ name }) => name !== taxName),
  };
}

/** What to say beside each field of the company. */
export function billingMistakes(
  { name, place, numbers }: ReturnType<typeof checkBusinessBuyer>["mistakes"],
  { country, rows, mistakes: { missing } }: PlaceForm,
  say: SayToBuyers,
): BillingMistakes {
  const inPlace = rows.flat().flatMap((part) => {
    const mistake = place[part];
    return mistake === undefined ? [] : [[billingPlace[part], mistake]];
  });
  const inNumbers = numbersOf(country).flatMap(({ name, field }) => {
    const why = numbers.find((one) => one.name === name)?.why;
    if (!why) return [];
    if (why === "missing") return [[field, missing]];
    return [[field, say(why === "elsewhere" ? "numberElsewhere" : "numberWrong", { name })]];
  });
  return {
    ...(name && { companyName: missing }),
    ...Object.fromEntries([...inPlace, ...inNumbers]),
  };
}
