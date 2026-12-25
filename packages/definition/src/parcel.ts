/** Something that a buyer chose, such as a jumper in S and Moss. */
interface Chosen {
  readonly title: string;
  readonly options: { readonly [name: string]: string };
}

/** What a buyer would call it, such as "Moor jumper, S, Moss". */
export const nameOfThing = ({ title, options }: Chosen) =>
  [title, ...Object.values(options)].join(", ");

/** The same with how many, such as "Moor jumper, S, Moss × 2". */
export const describeThing = ({ quantity, ...thing }: Chosen & { readonly quantity: number }) =>
  quantity > 1 ? `${nameOfThing(thing)} × ${quantity}` : nameOfThing(thing);

interface Address {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country: string;
}

/** Where the postcode has the last line before the country. Elsewhere it stands before the town. */
const postcodeLast = new Set(["GB", "IE"]);

/** An address as somebody writes it on a parcel, with the country in the language of the reader. */
export function addressLines(
  { line1, line2, city, region, postcode, country }: Address,
  language: string,
) {
  const place = postcodeLast.has(country)
    ? [city, region, postcode]
    : [[postcode, city].filter(Boolean).join(" "), region];
  const countryName = new Intl.DisplayNames(language, { type: "region" }).of(country) ?? country;
  return [line1, line2, ...place, countryName].filter(Boolean);
}
