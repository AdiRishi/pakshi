import type { Place, PlacePart } from "./address.ts";

/** One of the states, provinces or islands of a country. */
export interface Region {
  /** What an address keeps, such as "RJ". */
  readonly code: string;
  /** In the language of the reader, such as "Rajasthan". */
  readonly name: string;
  /** What else people and browsers write for it, such as "राजस्थान". */
  readonly also?: readonly string[];
  /** A regular expression for how its postcodes begin. */
  readonly postcodes?: string;
}

/**
 * What an address needs in one country, with every word in the language of the reader. It is plain
 * data for a page, which so loads one country and not the world.
 */
export interface PlaceForm {
  readonly country: string;
  /** The parts in the order of the country. Those of one row stand on one line of an address. */
  readonly rows: readonly (readonly PlacePart[])[];
  readonly labels: Readonly<Record<PlacePart, string>>;
  /** What can't be left out. */
  readonly needs: readonly PlacePart[];
  /** Where the country has none, nobody is asked for one. */
  readonly postcode: { readonly pattern: string; readonly example: string } | null;
  /** All that there are, by their names. Empty if people write the region themselves. */
  readonly regions: readonly Region[];
  /** What to say beside a part. */
  readonly mistakes: {
    readonly missing: string;
    readonly postcode: string;
    readonly region: string;
  };
}

/** For `autocomplete`, so that a browser fills in what it knows. */
export const autoComplete = {
  line1: "address-line1",
  line2: "address-line2",
  city: "address-level2",
  region: "address-level1",
  postcode: "postal-code",
} as const satisfies Record<PlacePart, string>;

/** Turns digits of any script into 0 to 9. In each script, all ten follow each other. */
const plainDigits = (text: string) =>
  text.normalize("NFKC").replaceAll(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    let zero = code;
    while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
    return String(code - zero);
  });

/** Puts spaces and hyphens where the example has them, counted from the end. */
function spacedLike(example: string, bare: string) {
  const signs = Array.from(example.matchAll(/[ -]/gu), ({ 0: sign, index }) => ({
    sign,
    at: bare.length - example.slice(index + 1).replaceAll(/[ -]/gu, "").length,
  }));
  return signs
    .filter(({ at }) => at > 0)
    .reduceRight((text, { sign, at }) => text.slice(0, at) + sign + text.slice(at), bare);
}

/**
 * A postcode as the post writes it: "ls61ah" becomes "LS6 1AH", and "CH-8001" becomes "8001".
 * `null` if it can't be one of this country.
 */
export function tidyPostcode({ postcode }: Pick<PlaceForm, "postcode">, typed: string) {
  if (!postcode) return null;
  const text = plainDigits(typed).trim().toUpperCase().replaceAll(/\s+/gu, " ");
  const bare = text.replaceAll(/[^\p{L}\d]/gu, "");
  const pattern = new RegExp(`^(?:${postcode.pattern})$`, "u");
  const ways = [spacedLike(postcode.example, bare), text, bare, bare.replace(/^\p{L}+/u, "")];
  return ways.find((way) => pattern.test(way)) ?? null;
}

/**
 * The regions that a postcode can be in. Mostly it is one. 0872 in Australia belongs to three, and
 * then only the buyer knows.
 */
export const regionsAt = ({ regions }: Pick<PlaceForm, "regions">, postcode: string) =>
  regions.filter(
    ({ postcodes }) =>
      postcodes !== undefined && new RegExp(`^(?:${postcodes})`, "u").test(postcode),
  );

/** Without accents and capitals, as people write names in a hurry. */
const simple = (text: string) =>
  text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().trim();

const findRegion = ({ regions }: PlaceForm, typed: string) =>
  regions.find(({ code, name, also = [] }) =>
    [code, name, ...also].some((one) => simple(one) === simple(typed)),
  );

/**
 * Reads what somebody typed: the postcode as the post writes it, the region as its code, and from the
 * postcode if they left it out. A postcode that is of another region than the chosen one is fine,
 * because no list is always right, and nobody should be unable to order for that.
 */
export function readPlace(form: PlaceForm, typed: Place) {
  const { rows, needs, regions, mistakes: say } = form;
  const asked = new Set(rows.flat());
  const postcode = tidyPostcode(form, typed.postcode);
  const [only, ...others] = postcode === null ? [] : regionsAt(form, postcode);
  const known = typed.region.trim()
    ? findRegion(form, typed.region)?.code
    : others.length
      ? undefined
      : only?.code;
  const place: Place = {
    country: form.country,
    line1: typed.line1.trim(),
    line2: typed.line2.trim(),
    city: typed.city.trim(),
    region: known ?? typed.region.trim(),
    postcode: postcode ?? typed.postcode.trim(),
  };
  const mistakes: { [Part in PlacePart]?: string } = Object.fromEntries(
    needs.filter((part) => !place[part]).map((part) => [part, say.missing]),
  );
  if (asked.has("postcode") && place.postcode && postcode === null)
    mistakes.postcode = say.postcode;
  if (asked.has("region") && place.region && regions.length && known === undefined)
    mistakes.region = say.region;
  // The right postcode mostly fills in the region.
  if (mistakes.postcode && !place.region && regions.some(({ postcodes }) => postcodes))
    delete mistakes.region;
  return { place, mistakes };
}
export type PlaceMistakes = ReturnType<typeof readPlace>["mistakes"];
