import type { Reader } from "@repo/definition/texts";

import { partsOfPlace, type PlacePart } from "./address.ts";
import type { Country } from "./country.ts";
import type { PlaceForm, Region } from "./form.ts";
import { readRegions } from "./regions.ts";
import { forVisitors } from "./texts/index.ts";
import { world } from "./world.gen.ts";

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
  const rows = lines.flatMap((line): PlacePart[][] => {
    const others = line.filter((part) => !alone(part));
    const street = line.filter(alone).map((part) => [part]);
    return others.length ? [...street, others] : street;
  });
  if (!format.includes("%D"))
    rows.splice(1 + rows.findIndex((row) => row.includes("line1")), 0, ["line2"]);
  return rows;
}

/** Every country that has a code. */
export const countries: readonly string[] = Object.keys(world);

/** What an address needs in this country, or `undefined` if there is no such country. */
export function placeForm(code: string, reader: Reader): PlaceForm | undefined {
  const country = world[code];
  if (!country) return undefined;
  const say = forVisitors.in(reader);
  const { format, latin = format, needs, postcode } = country;
  const { city = "city", area, region = "province", zip = "postal" } = country;
  const rows = rowsOf(readsIt(country, reader.tag) ? format : latin);
  const asked = rows.flat();
  const [pattern = "", example = ""] = postcode ?? [];
  return {
    country: code,
    rows,
    labels: {
      line1: say("line1"),
      line2: say(area ? `line2.${area}` : "line2"),
      city: say(`city.${city}`),
      region: say(`region.${region}`),
      postcode: say(`postcode.${zip}`),
    },
    needs: asked.filter((part) => needs.includes(letters[part])),
    postcode: asked.includes("postcode") ? { pattern, example } : null,
    regions: asked.includes("region") ? regionsFor(country, reader) : [],
    mistakes: {
      missing: say("missing"),
      postcode: say("postcodeWrong", { example }),
      region: say("regionWrong"),
    },
  };
}

export { addressLines } from "./lines.ts";
