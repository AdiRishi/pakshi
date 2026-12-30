import { readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { readerOf } from "@repo/definition/texts";

import type { BusinessBuyer } from "../contract/document.ts";
import { rulesOf } from "./countries.ts";

/** Check the buyer's own registrations. Only sellers need a tax number to collect tax. */
export function readBusinessBuyer(
  buyer: typeof BusinessBuyer.Type,
): typeof BusinessBuyer.Type | string {
  const name = buyer.name.trim();
  if (!name) return "Give the legal name of the business.";
  const form = placeForm(buyer.place.country, readerOf("en", {}));
  if (!form) return "Choose a country for the billing address.";
  const { place, mistakes } = readPlace(form, buyer.place);
  if (!place.line1 || Object.keys(mistakes).length)
    return "Give a complete billing address for the business.";

  const rules = rulesOf(place.country);
  const { taxNumber, otherNumbers } = buyer;
  if (taxNumber) {
    const rule = rules.taxNumber;
    const number = taxNumber.number.replaceAll(/\s/gu, "");
    if (taxNumber.name !== rule.name || !number || (rule.pattern && !rule.pattern.test(number)))
      return `Give a valid ${rule.name} for the business.`;
    if (rule.regionOf && rule.regionOf(number) !== place.region)
      return `The ${rule.name} belongs to a different region than the billing address.`;
  }
  const names = new Set<string>();
  for (const registration of otherNumbers) {
    if (!rules.otherNumbers.some((rule) => rule.name === registration.name))
      return "Use registration numbers for the country of the business.";
    if (!registration.number.trim() || names.has(registration.name))
      return `Give one ${registration.name} for the business.`;
    names.add(registration.name);
  }
  const missing = rules.otherNumbers.find((rule) => rule.isNeeded && !names.has(rule.name));
  if (missing) return `Give the ${missing.name} of the business.`;
  return {
    kind: "business",
    name,
    place,
    taxNumber: taxNumber && { name: rules.taxNumber.name, number: taxNumber.number.trim() },
    otherNumbers: otherNumbers.map((one) => ({ name: one.name, number: one.number.trim() })),
  };
}
