import type { Place } from "./address.ts";
import { findCountry } from "./find.ts";
import { readRegions } from "./regions.ts";

/** The scripts of the regions' names, apart from Latin. */
const scripts = [
  /\p{Script=Han}/u,
  /\p{Script=Hangul}/u,
  /\p{Script=Arabic}/u,
  /\p{Script=Devanagari}/u,
  /\p{Script=Cyrillic}/u,
  /\p{Script=Thai}/u,
  /\p{Script=Armenian}/u,
];
const otherLetter = /(?!\p{Script=Latin})\p{L}/u;

/** What stands right before a value, such as "CH-" before a postcode, goes with it. */
const place = /([^\s%,]*)%(\w)/gu;

/** Without the signs that joined it to something that nobody wrote. */
const tidy = (line: string) =>
  line
    .replaceAll(/\s+/gu, " ")
    .replaceAll(/(?:, ?)+,/gu, ",")
    .replaceAll(/^[ ,-]+|[ ,-]+$/gu, "");

/** The second line follows the street, or a comma where something else is on that line. */
const withSecondLine = (format: string) => {
  if (format.includes("%D")) return format;
  return format.replace("%A", /%A$/mu.test(format) ? "%A\n%D" : "%A, %D");
};

/** A region in the letters of the address that it belongs to. */
function nameLike(
  text: string,
  { written, own, translated }: ReturnType<typeof readRegions>[number],
) {
  const script = scripts.find((one) => one.test(text));
  return (
    [written, own, ...translated.map(([, name]) => name)].find((name) => script?.test(name)) ??
    written
  );
}

/**
 * An address as the post of its country writes it, with the country in the language of the reader. A
 * `name` stands where it belongs there, which is mostly the first line. What somebody typed is there
 * also if the country doesn't ask for it, except a region, which can be a code that nobody reads.
 */
export function addressLines(
  address: Place & { readonly name?: string },
  locale: string,
): readonly string[] {
  const { name = "", line1, line2, city, region, postcode } = address;
  const country = findCountry(address.country) ?? { format: "%N\n%A\n%C", needs: "" };
  const isLocal = otherLetter.test(line1 + city);
  const format = (isLocal ? undefined : country.latin) ?? country.format;
  const known = readRegions(country).find(({ code }) => code === region);
  const latin = country.regions?.latin ? known?.latin : known?.written;
  const written = isLocal ? known && nameLike(line1 + city, known) : latin;
  const values = new Map([
    ["N", name],
    ["A", line1],
    ["D", line2],
    ["C", city],
    ["S", written ?? region],
    ["Z", postcode],
  ]);
  const lines = withSecondLine(format)
    .split("\n")
    .map((line) =>
      tidy(
        line.replaceAll(place, (_, before: string, letter: string) => {
          const value = values.get(letter);
          return value ? before + value : "";
        }),
      ),
    );
  const elsewhere = [...values].filter(
    ([letter]) => !format.includes(`%${letter}`) && letter !== "D" && letter !== "S",
  );
  // It throws for a text that can't be the code of anything.
  const inWords = findCountry(address.country) && new Intl.DisplayNames(locale, { type: "region" });
  return [
    ...lines,
    ...elsewhere.map(([, value]) => value),
    inWords?.of(address.country) ?? address.country,
  ].filter(Boolean);
}
