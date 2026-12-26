import type { Place } from "./address.ts";
import { readRegions } from "./regions.ts";
import { world } from "./world.gen.ts";

/** A town, a street or a name that isn't in Latin letters. */
const isInOwnScript = ({ line1, city }: Place) => /(?!\p{Script=Latin})\p{L}/u.test(line1 + city);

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

/**
 * An address as the post of its country writes it, with the country in the language of the reader. A
 * `name` stands where it belongs there, which is mostly the first line. Nothing that somebody typed
 * is left out, also if the country doesn't ask for it.
 */
export function addressLines(
  address: Place & { readonly name?: string },
  locale: string,
): readonly string[] {
  const { name = "", line1, line2, city, region, postcode } = address;
  const country = world[address.country] ?? { format: "%N\n%A\n%C", needs: "" };
  const isLocal = isInOwnScript(address);
  const format = (isLocal ? undefined : country.latin) ?? country.format;
  const known = readRegions(country).find(({ code }) => code === region);
  const written = isLocal || !country.regions?.latin ? known?.written : known?.latin;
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
    ([letter]) => !format.includes(`%${letter}`) && letter !== "D",
  );
  const names = new Intl.DisplayNames(locale, { type: "region" });
  return [
    ...lines,
    ...elsewhere.map(([, value]) => value),
    address.country && (names.of(address.country) ?? address.country),
  ].filter(Boolean);
}
