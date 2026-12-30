import { type PlaceForm, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { readerOf } from "@repo/definition/texts";

import type { BusinessBuyer } from "../contract/document.ts";
import { rulesOf } from "./countries.ts";

type Business = typeof BusinessBuyer.Type;

/** In English, for whoever wrote the code. */
const sentences = {
  wrong: (name: string) => `Give a valid ${name} for the business.`,
  elsewhere: (name: string) =>
    `The ${name} belongs to a different region than the billing address.`,
  unknown: () => "Use registration numbers for the country of the business.",
  repeated: (name: string) => `Give one ${name} for the business.`,
  missing: (name: string) => `Give the ${name} of the business.`,
};
export interface WrongNumber {
  /** What the number is called in the country of the business, such as "ABN". */
  readonly name: string;
  readonly why: keyof typeof sentences;
}

/**
 * Checks each part of a business against the rules of its country, whose form of an address `form` is.
 * Only sellers need a tax number to collect tax.
 */
export function checkBusinessBuyer(buyer: Business, form: PlaceForm) {
  const name = buyer.name.trim();
  const { place, mistakes } = readPlace(form, buyer.place);
  const rules = rulesOf(form.country);
  const { taxNumber, otherNumbers } = buyer;
  const wrongNumbers: WrongNumber[] = [];
  if (taxNumber) {
    const { name, pattern, regionOf } = rules.taxNumber;
    const number = taxNumber.number.replaceAll(/\s/gu, "");
    if (taxNumber.name !== name || !number || (pattern && !pattern.test(number)))
      wrongNumbers.push({ name, why: "wrong" });
    else if (regionOf && regionOf(number) !== place.region)
      wrongNumbers.push({ name, why: "elsewhere" });
  }
  const names = new Set<string>();
  for (const { name, number } of otherNumbers) {
    if (!rules.otherNumbers.some((rule) => rule.name === name))
      wrongNumbers.push({ name, why: "unknown" });
    else if (!number.trim() || names.has(name)) wrongNumbers.push({ name, why: "repeated" });
    names.add(name);
  }
  for (const { name, isNeeded } of rules.otherNumbers)
    if (isNeeded && !names.has(name)) wrongNumbers.push({ name, why: "missing" });
  return {
    buyer: {
      kind: "business",
      name,
      place,
      taxNumber: taxNumber && { name: rules.taxNumber.name, number: taxNumber.number.trim() },
      otherNumbers: otherNumbers.map((one) => ({ name: one.name, number: one.number.trim() })),
    } satisfies Business,
    mistakes: { name: !name, place: mistakes, numbers: wrongNumbers },
  };
}

/** The business as its documents name it, or the first mistake in it. */
export function readBusinessBuyer(typed: Business): Business | string {
  if (!typed.name.trim()) return "Give the legal name of the business.";
  const form = placeForm(typed.place.country, readerOf("en", {}));
  if (!form) return "Choose a country for the billing address.";
  const { buyer, mistakes } = checkBusinessBuyer(typed, form);
  if (Object.keys(mistakes.place).length)
    return "Give a complete billing address for the business.";
  const [wrong] = mistakes.numbers;
  return wrong ? sentences[wrong.why](wrong.name) : buyer;
}
