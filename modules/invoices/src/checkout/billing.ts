import type { PlaceForm, PlacePart } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { textIn } from "@repo/pages";

import type { BusinessBuyer } from "../contract/index.ts";
import { checkBusinessBuyer, rulesOf } from "../rules/index.ts";
import { forVisitors } from "../texts/index.ts";

type Billing = typeof BusinessBuyer.Type;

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
export const checkoutFieldLimit = 200;

/**
 * The company as somebody typed it, `null` if they buy for themselves, and `undefined` if the page
 * didn't ask. A state, a postcode and a registration count only for the country they were asked for.
 */
export function billingIn(form: FormData): Billing | null | undefined {
  if (!form.has(billingFieldsOf)) return undefined;
  if (!form.has("forCompany")) return null;
  const read = (name: BillingField) => textIn(form, name).trim().slice(0, checkoutFieldLimit);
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

/** Until the buyer chooses a billing country, use the country of delivery or the seller. */
export function companyIn(billing: Billing | null, country: string, reader: Reader) {
  if (!billing) return null;
  const billTo = placeForm(billing.place.country, reader) ?? placeForm(country, reader);
  if (!billTo) throw new Error(`There is no address form for ${country}.`);
  return {
    billTo,
    billing: { ...billing, place: { ...billing.place, country: billTo.country } },
  };
}

/** Without scripts, a buyer can submit before seeing the fields for the chosen country. */
export function billingReview(form: FormData, billTo: PlaceForm | null) {
  return form.has(billingFieldsOf) && billTo && form.get(billingFieldsOf) !== billTo.country
    ? forVisitors.said("checkCompany")
    : null;
}

/** The company as it appears on the invoice, with mistakes beside the fields of its country. */
export function checkBilling(billing: Billing, form: PlaceForm, language: Reader) {
  const say = forVisitors.in(language);
  const {
    country,
    rows,
    mistakes: { missing },
  } = form;
  const {
    buyer,
    mistakes: { name, place, numbers },
  } = checkBusinessBuyer(billing, form);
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
  const mistakes: BillingMistakes = {
    ...(name && { companyName: missing }),
    ...Object.fromEntries([...inPlace, ...inNumbers]),
  };
  return { buyer, mistakes };
}
