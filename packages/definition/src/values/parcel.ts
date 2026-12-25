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

/** Where the post doesn't arrive without a postcode. */
const withPostcodes = new Set(
  "AT AU BE BR CA CH CN CZ DE DK EE ES FI FR GB GR HR HU IN IT JP KR LT LU LV MX MY NL NO NZ PH PL PT RO SE SG SI SK TH TR TW US ZA".split(
    " ",
  ),
);
export const needsPostcode = (country: string) => withPostcodes.has(country);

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
