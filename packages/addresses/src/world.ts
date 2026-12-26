import type { Reader } from "@repo/definition/texts";

import { partsOfPlace, type PlacePart } from "./address.ts";
import type { Country } from "./country.ts";
import { findCountry } from "./find.ts";
import type { PlaceForm, Region } from "./form.ts";
import { readRegions } from "./regions.ts";
import { forVisitors } from "./texts/index.ts";

const letters = { line1: "A", line2: "D", city: "C", region: "S", postcode: "Z" } as const;
const partOf = new Map<string, PlacePart>(partsOfPlace.map((part) => [letters[part], part]));
/** "en" of "en-GB". */
const mainPart = (tag: string) => tag.split("-")[0] ?? tag;

/** Whether somebody reads the language in which a country names its regions. */
const readsIt = ({ language = "en" }: Country, tag: string) => mainPart(language) === mainPart(tag);

function regionsFor(country: Country, { tag, locale }: Reader): readonly Region[] {
  const { compare } = new Intl.Collator(locale);
  return readRegions(country)
    .map(({ code, written, own, latin, postcodes, translated }): Region => {
      const theirs = translated.find(([language]) => language === mainPart(tag))?.[1];
      const name = theirs || (readsIt(country, tag) ? own : latin);
      const all = new Set([written, own, latin, ...translated.map(([, other]) => other)]);
      const also = [...all].filter((other) => other && other !== name && other !== code);
      return {
        code,
        name,
        ...(also.length > 0 && { also }),
        ...(postcodes && { postcodes }),
      };
    })
    .toSorted((one, other) => compare(one.name, other.name));
}

/** The parts on each line of an address. The street and what belongs to it have a line each. */
function rowsOf(format: string) {
  const lines = format
    .split("\n")
    .map((line) =>
      [...line.matchAll(/%(\w)/gu)].flatMap(([, letter = ""]) => partOf.get(letter) ?? []),
    );
  const alone = (part: PlacePart) => part === "line1" || part === "line2";
  const rows = lines.flatMap((line) => {
    const inRows: PlacePart[][] = [];
    for (const part of line) {
      const last = inRows.at(-1);
      if (last && !alone(part) && !last.some(alone)) last.push(part);
      else inRows.push([part]);
    }
    return inRows;
  });
  if (!format.includes("%D"))
    rows.splice(1 + rows.findIndex((row) => row.includes("line1")), 0, ["line2"]);
  return rows;
}

/** What an address needs in this country, or `undefined` if there is no such country. */
export function placeForm(code: string, reader: Reader): PlaceForm | undefined {
  const country = findCountry(code);
  if (!country) return undefined;
  const say = forVisitors.in(reader);
  const { format, latin = format, needs, postcode } = country;
  const { city = "city", area, flat, region = "province", street, zip = "postal", phone } = country;
  const rows = rowsOf(readsIt(country, reader.tag) ? format : latin);
  const asked = rows.flat();
  const second = area ?? flat;
  const [pattern = "", example = ""] = postcode ?? [];
  const prefix = /([^\s%]+)%Z/u.exec(format)?.[1];
  return {
    country: code,
    rows,
    labels: {
      line1: say(street ? `line1.${street}` : "line1"),
      line2: say(second ? `line2.${second}` : "line2"),
      city: say(`city.${city}`),
      region: say(`region.${region}`),
      postcode: say(`postcode.${zip}`),
    },
    needs: asked.filter((part) => needs.includes(letters[part])),
    needsPhone: phone !== undefined,
    postcode: asked.includes("postcode") ? { pattern, example, ...(prefix && { prefix }) } : null,
    regions: asked.includes("region") ? regionsFor(country, reader) : [],
    mistakes: {
      missing: say("missing"),
      postcode: say("postcodeWrong", { example }),
      region: say("regionWrong"),
    },
  };
}

export { readAnywhere, type WrongPart } from "./check.ts";
export { countries } from "./find.ts";
export { addressLines } from "./lines.ts";

/** A country, or a region of it, in the words of whoever reads: "Rajasthan, India". */
export function placeInWords(
  { country, region }: { readonly country: string; readonly region: string },
  reader: Reader,
) {
  const inWords = new Intl.DisplayNames(reader.locale, { type: "region" }).of(country) ?? country;
  const form = placeForm(country, reader);
  const known = form?.regions.find(({ code }) => code === region)?.name;
  // Where addresses have no region, it is a code that nobody there reads.
  const typed = form?.rows.flat().includes("region") ? region : "";
  return [known ?? typed, inWords].filter(Boolean).join(", ");
}
