import type { Country } from "../src/country.ts";

type Correct = (country: Country) => Partial<Country>;

const american: Correct = () => ({ flat: "apartment", city: "only" });

const inHindi = (names: string) => names.replace("गोआ", "गोवा").replace("पांडिचेरी", "पुदुच्चेरी");

/** What Google has another way than the people and the post of a country. */
const all = {
  // Google's labels have other names for the emirates than its lists.
  AE: ({ regions }) => ({
    flat: "area",
    phone: "needed",
    ...(regions?.names && {
      regions: {
        ...regions,
        keys: regions.names.replace("ام القيوين", "أم القيوين"),
        names: undefined,
      },
    }),
  }),
  AS: american,
  CA: american,
  GU: american,
  // Google has only the codes of the provinces, and people there write the names.
  ES: ({ regions }) => ({
    ...(regions?.names && { regions: { ...regions, keys: regions.names, names: undefined } }),
  }),
  // A townland belongs to the street there, so the second line is free for a flat.
  IE: () => ({ format: "%N\n%A\n%C\n%S\n%Z", area: undefined, street: "townland" }),
  IN: ({ regions }) => ({
    ...(regions?.translated?.hi && {
      regions: {
        ...regions,
        translated: { ...regions.translated, hi: inHindi(regions.translated.hi) },
      },
    }),
  }),
  MP: american,
  // "PORT LOUIS 11213", and "R0000" on Rodrigues, says the Universal Postal Union in January 2026.
  // https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/musEn.pdf
  MU: () => ({
    format: "%N\n%A\n%C %Z",
    postcode: ["\\d{3}(?:\\d{2}|[A-Z]{2}\\d{3})|R\\d{4}", "11213"],
  }),
  MZ: ({ format }) => ({ format: format.replace("%C%S", "%C %S") }),
  PR: american,
  US: american,
  VI: american,
} satisfies Record<string, Correct>;

export const corrections = new Map<string, Correct>(Object.entries(all));
