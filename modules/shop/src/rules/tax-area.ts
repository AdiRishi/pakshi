import { euCountries } from "@repo/addresses";

/** A country, and its region if somebody knows it. */
export interface TaxPlace {
  readonly country: string;
  readonly region: string;
}

/** Their buyers pay the tax of another country, as if they lived there. */
const partOf = new Map([
  ["IM", "GB"],
  ["MC", "FR"],
]);

/**
 * Las Palmas, Santa Cruz de Tenerife, Ceuta and Melilla, which the VAT of Spain and of the EU leaves out:
 * https://taxation-customs.ec.europa.eu/taxation/vat/vat-directive/how-does-vat-work/territorial-scope_en
 */
const leftOut = new Set(["ES-GC", "ES-TF", "ES-CE", "ES-ML"]);

/** Such as "US-WA", or "FR" for all of France. */
export const placeKey = ({ country, region }: TaxPlace) =>
  region ? `${country}-${region}` : country;

export const placeOfKey = (key: string): TaxPlace => ({
  country: key.slice(0, 2),
  region: key.slice(3),
});

/** The place whose tax counts for somebody who lives here. */
export function taxPlaceOf({ country, region }: TaxPlace): TaxPlace {
  const other = partOf.get(country);
  return other === undefined ? { country, region } : { country: other, region: "" };
}

/** Whether the tax of its country doesn't count there, although the address names the country. */
export const isLeftOut = (place: TaxPlace) => leftOut.has(placeKey(place));

/**
 * Where goods can go without leaving the area of a tax. The EU is one, so nothing that stays in it is an
 * export.
 */
export function areaOf(place: TaxPlace) {
  if (isLeftOut(place)) return placeKey(place);
  return euCountries.includes(place.country) ? "EU" : place.country;
}
