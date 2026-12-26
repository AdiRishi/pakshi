// Brings `src/world.gen.ts` to what Google knows today, for all countries. Run it with
// `node scripts/read-google.ts` in this package, and read the diff.
// https://github.com/google/libaddressinput/wiki/AddressValidationMetadata describes the source.
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import type { Country } from "../src/country.ts";
import { corrections } from "./corrections.ts";

/** What Google has for one country, or for one in another of its languages. */
interface Source {
  readonly key?: string;
  readonly countries?: string;
  readonly lang?: string;
  readonly languages?: string;
  readonly fmt?: string;
  readonly lfmt?: string;
  readonly require?: string;
  readonly zip?: string;
  readonly zipex?: string;
  readonly state_name_type?: Country["region"];
  readonly zip_name_type?: Country["zip"];
  readonly locality_name_type?: Country["city"];
  readonly sublocality_name_type?: Country["area"] | "townland";
  readonly sub_keys?: string;
  readonly sub_isoids?: string;
  readonly sub_names?: string;
  readonly sub_lnames?: string;
  readonly sub_zips?: string;
}

const address = "https://chromium-i18n.appspot.com/ssl-address/data";

async function read(path: string, tries = 5): Promise<Source> {
  const response = await fetch(address + path);
  const text = await response.text();
  // Now and then it answers with a page that says "not found" for a country that it has.
  if (text.startsWith("{")) return JSON.parse(text);
  if (tries === 0) throw new Error(`Google gave nothing for ${path}.`);
  await delay(1000);
  return read(path, tries - 1);
}

/** The languages that Pakshi writes to visitors in, apart from Kreol. */
const ours = ["en", "fr", "hi", "ar"];

/**
 * Leaves out what Pakshi doesn't ask for: a company, French sorting codes and parts that belong to
 * the street. A line without any part of the address only repeats the country.
 */
const cutFormat = (format: string) =>
  format
    .replaceAll(/%[OXTFL]/gu, "")
    .split("%n")
    .map((line) => line.trim())
    .filter((line) => line.includes("%"))
    .join("\n");

const split = (list = "") => list.split("~");

const codesOf = ({ sub_keys, sub_isoids }: Source) => {
  const isoIds = split(sub_isoids);
  return split(sub_keys).map((key, index) => isoIds[index] || key);
};

/** The regions as columns, which take a third less room than a list of objects. */
function regionsOf(source: Source, others: readonly (readonly [language: string, Source])[]) {
  const keys = split(source.sub_keys);
  const codes = codesOf(source);
  const twice = codes.find((code, index) => codes.indexOf(code) !== index);
  if (twice !== undefined) throw new Error(`${source.key} has two regions with the code ${twice}.`);
  const translated = others.flatMap(([language, other]) => {
    // In another language they can stand in another order.
    const names = split(other.sub_names ?? other.sub_lnames ?? other.sub_keys);
    const byCode = new Map(codesOf(other).map((code, at) => [code, names[at]]));
    const own = codes.map((code) => byCode.get(code) ?? "");
    return own.some(Boolean) ? [[language, own.join("~")] as const] : [];
  });
  return {
    codes: codes.join("~"),
    ...(codes.some((code, index) => code !== keys[index]) && {
      keys: keys.map((key, index) => (key === codes[index] ? "" : key)).join("~"),
    }),
    ...(source.sub_names !== undefined && { names: source.sub_names }),
    ...(source.sub_lnames !== undefined && { latin: source.sub_lnames }),
    ...(source.sub_zips !== undefined && { postcodes: source.sub_zips }),
    ...(translated.length > 0 && { translated: Object.fromEntries(translated) }),
  };
}

/** Only Ireland has townlands, and it is corrected. */
const areaOf = ({ sublocality_name_type: area }: Source) =>
  area === "townland" ? "suburb" : (area ?? "suburb");

async function countryOf(code: string): Promise<Country> {
  const source = await read(`/${code}`);
  const { lang = "en", languages = "", fmt = "%N%n%A%n%C", require: needs = "AC" } = source;
  const others = await Promise.all(
    split(languages)
      .filter((language) => language !== lang && ours.includes(language))
      .map(async (language) => [language, await read(`/${code}--${language}`)] as const),
  );
  const country: Country = {
    format: cutFormat(fmt),
    ...(source.lfmt !== undefined && { latin: cutFormat(source.lfmt) }),
    needs: needs.replaceAll(/[^ACSZ]/gu, ""),
    ...(lang !== "en" && { language: lang }),
    ...(source.zip !== undefined &&
      fmt.includes("%Z") && {
        postcode: [source.zip, split(source.zipex?.replaceAll(",", "~"))[0] ?? ""],
      }),
    ...(source.locality_name_type && { city: source.locality_name_type }),
    ...(fmt.includes("%D") && { area: areaOf(source) }),
    ...(source.state_name_type && { region: source.state_name_type }),
    ...(source.zip_name_type && { zip: source.zip_name_type }),
    ...(source.sub_keys !== undefined &&
      fmt.includes("%S") && { regions: regionsOf(source, others) }),
  };
  return { ...country, ...corrections.get(code)?.(country) };
}

const codes = split((await read("")).countries);
const world: [string, Country][] = [];
while (codes.length)
  world.push(
    ...(await Promise.all(
      codes.splice(0, 10).map(async (code) => [code, await countryOf(code)] as const),
    ).then((some) => some.map(([code, country]): [string, Country] => [code, country]))),
  );
const lines = world.map(([code, country]) => `  ${code}: ${JSON.stringify(country)},`);
await writeFile(
  new URL("../src/world.gen.ts", import.meta.url),
  `/*! Address data by Google, https://github.com/google/libaddressinput, CC BY 4.0. Pakshi keeps a part of it, in another form. */
import type { Country } from "./country.ts";

/** Made by \`scripts/read-google.ts\`. */
export const world: Readonly<Record<string, Country>> = {
${lines.join("\n")}
};
`,
);
