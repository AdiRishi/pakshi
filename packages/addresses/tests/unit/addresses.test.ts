import { readerOf } from "@repo/definition/texts";
import { assert, describe, expect, it } from "vitest";

import { type Place, placeIn, readPlace, regionsAt, tidyPostcode } from "../../src/index.ts";
import { addressLines, countries, placeForm, readAnywhere } from "../../src/world.ts";

const formOf = (country: string, language = "en") => {
  const form = placeForm(country, readerOf(language, {}));
  if (!form) throw new Error(`There is no ${country}.`);
  return form;
};

const place = (country: string, parts: Partial<Place>): Place => ({
  line1: "1 High Street",
  line2: "",
  city: "",
  region: "",
  postcode: "",
  ...parts,
  country,
});

describe("delivery addresses", () => {
  it.each([
    ["US", "Portland", "97210", "OR", ["Portland, OR 97210", "United States"]],
    ["IN", "Mumbai", "400 001", "MH", ["Mumbai 400001", "Maharashtra", "India"]],
    ["AU", "Fitzroy", "3065", "VIC", ["Fitzroy VIC 3065", "Australia"]],
  ] as const)(
    "fills in the state for %s delivery to %s %s",
    (country, city, postcode, region, lines) => {
      const typed = place(country, { city, postcode });
      const result = readPlace(formOf(country), typed);
      expect(result.mistakes).toEqual({});
      expect(result.place.region).toBe(region);
      expect(addressLines(result.place, "en-GB")).toEqual(["1 High Street", ...lines]);
    },
  );

  it("lets the buyer choose a state for the shared Australian postcode 0872", () => {
    const form = formOf("AU");
    const typed = place("AU", { city: "Yulara", postcode: "0872" });
    expect(
      regionsAt(form, "0872")
        .map(({ code }) => code)
        .sort(),
    ).toEqual(["NT", "SA", "WA"]);
    expect(readPlace(form, typed)).toEqual({
      place: typed,
      mistakes: { region: expect.stringMatching(/\S/u) },
    });
    const chosen = { ...typed, region: "NT" };
    expect(readPlace(form, chosen)).toEqual({ place: chosen, mistakes: {} });
  });

  it("keeps the buyer's state even when the PIN suggests another", () => {
    const typed = place("IN", { city: "Mumbai", postcode: "110001", region: "maharashtra" });
    expect(readPlace(formOf("IN"), typed)).toEqual({
      place: { ...typed, region: "MH" },
      mistakes: {},
    });
  });

  it("prints Maharashtra in the script of the street after reading Hindi digits", () => {
    const typed = place("IN", {
      line1: "१२ बाजार मार्ग",
      city: "मुंबई",
      region: "महाराष्ट्र",
      postcode: "४००००१",
    });
    const result = readPlace(formOf("IN"), typed);
    expect(result.mistakes).toEqual({});
    expect(result.place).toMatchObject({ region: "MH", postcode: "400001" });
    expect(addressLines(result.place, "en")).toEqual([
      "१२ बाजार मार्ग",
      "मुंबई 400001",
      "महाराष्ट्र",
      "India",
    ]);
  });

  it.each([
    ["Port Louis", "", "Port Louis"],
    ["Port Louis", "11213", "Port Louis 11213"],
    ["Port Mathurin", "r3101", "Port Mathurin R3101"],
  ])("accepts a Mauritian address in %s with postcode %j", (city, postcode, town) => {
    const typed = place("MU", { line1: "8 rue des Fleurs", city, postcode });
    const result = readPlace(formOf("MU", "mfe"), typed);
    expect(result.mistakes).toEqual({});
    expect(addressLines(result.place, "fr")).toEqual(["8 rue des Fleurs", town, "Maurice"]);
  });

  it("keeps the flat and spaces the UK postcode when a site submits a place without a form", () => {
    const typed = place("GB", { line2: "Flat 4", city: "Leeds", postcode: "ls61ah" });
    const result = readAnywhere(typed);
    expect(result.wrong).toEqual([]);
    expect(addressLines(result.place, "en")).toEqual([
      "1 High Street",
      "Flat 4",
      "Leeds",
      "LS6 1AH",
      "United Kingdom",
    ]);
  });

  it("keeps the apartment and ZIP+4 when removing personal details from a US address", () => {
    const destination = place("US", {
      line2: "Apt 2",
      city: "Boston",
      region: "MA",
      postcode: "02108-1234",
    });
    const address = { ...destination, name: "Sam Example", phone: "+12025550134" };
    expect(placeIn(address)).toEqual(destination);
    expect(addressLines(address, "en")).toEqual([
      "Sam Example",
      "1 High Street",
      "Apt 2",
      "Boston, MA 02108-1234",
      "United States",
    ]);
  });
});

describe("postal labels", () => {
  it.each<[string, Partial<Place>, readonly string[]]>([
    ["US", { city: "Portland", postcode: "97210" }, ["Portland, 97210", "United States"]],
    ["FR", { city: "Lyon", postcode: "69001" }, ["69001 Lyon", "France"]],
    ["CH", { city: "Zürich", postcode: "8001" }, ["CH-8001 Zürich", "Switzerland"]],
    [
      "BR",
      { line2: "Centro", city: "Rio de Janeiro", region: "RJ", postcode: "20040-020" },
      ["Centro", "Rio de Janeiro-RJ", "20040-020", "Brazil"],
    ],
    ["AE", { city: "Marina", region: "DU" }, ["Dubai", "Marina", "United Arab Emirates"]],
    [
      "MU",
      { city: "Port Louis", region: "PL", postcode: "11213" },
      ["Port Louis 11213", "Mauritius"],
    ],
    ["ES", { city: "Getafe", region: "M", postcode: "28901" }, ["28901 Getafe Madrid", "Spain"]],
    ["IT", { city: "Como", region: "CO", postcode: "22100" }, ["22100 Como CO", "Italy"]],
    ["MZ", { city: "Beira", region: "S", postcode: "2100" }, ["2100 Beira Sofala", "Mozambique"]],
    [
      "IE",
      { line2: "Flat 4", city: "Dublin", region: "D" },
      ["Flat 4", "Dublin", "Co. Dublin", "Ireland"],
    ],
  ])("prints the local lines and country for %s", (country, parts, lines) => {
    expect(addressLines(place(country, parts), "en-GB")).toEqual(["1 High Street", ...lines]);
  });

  it("puts the recipient last in Japanese and first in Latin script", () => {
    const tokyo = { region: "13", postcode: "150-0002" };
    const japanese = place("JP", { ...tokyo, line1: "渋谷区渋谷2-21-1" });
    expect(addressLines({ ...japanese, name: "花" }, "ja")).toEqual([
      "〒150-0002",
      "東京都",
      "渋谷区渋谷2-21-1",
      "花",
      "日本",
    ]);
    const latin = place("JP", { ...tokyo, line1: "2-21-1 Shibuya" });
    expect(addressLines({ ...latin, name: "Hana" }, "fr")).toEqual([
      "Hana",
      "2-21-1 Shibuya, Tokyo",
      "150-0002",
      "Japon",
    ]);
  });

  it("prints Hong Kong Island in the script of the address for the same reader", () => {
    const region = "Hong Kong Island";
    const chinese = place("HK", { region, line1: "皇后大道中1號", city: "中環" });
    const latin = place("HK", { region, line1: "1 Queen's Road", city: "Central" });
    expect(addressLines(chinese, "en")[0]).toBe("香港島");
    expect(addressLines(latin, "en")).toContain("Hong Kong Island");
  });
});

describe("address forms", () => {
  it.each([
    ["IN", "hi", [["line1"], ["line2"], ["city", "postcode"], ["region"]]],
    ["JP", "ja", [["postcode"], ["region"], ["line1"], ["line2"]]],
    ["KR", "ko", [["region", "city"], ["line2"], ["line1"], ["postcode"]]],
  ] as const)("asks for fields in local order in %s", (country, language, rows) => {
    expect(formOf(country, language).rows).toEqual(rows);
  });

  it("offers an optional postcode in Mauritian Creole and requires only a street and town", () => {
    const form = formOf("MU", "mfe");
    expect(form.needs.toSorted()).toEqual(["city", "line1"]);
    expect(form.labels.postcode).toBe("Kod postal");
  });

  it("asks for a phone and emirate without a postcode in the UAE", () => {
    const form = formOf("AE");
    expect(form.needs.toSorted()).toEqual(["line1", "region"]);
    expect(form.needsPhone).toBe(true);
    expect(form.postcode).toBeNull();
  });

  it.each([
    ["AU", { city: "Suburb" }],
    ["US", { line2: expect.stringContaining("Apartment"), city: "City" }],
    ["IE", { line2: expect.stringContaining("Flat") }],
    ["AE", { line2: "Area" }],
  ] as const)("uses local terms for the English fields in %s", (country, labels) => {
    expect(formOf(country).labels).toMatchObject(labels);
  });

  it("offers Hindi PIN and state labels and accepts the English state name", () => {
    const india = formOf("IN", "hi");
    expect(india.labels).toMatchObject({ postcode: "पिन कोड", region: "राज्य" });
    expect(india.regions).toContainEqual(expect.objectContaining({ code: "MH", name: "महाराष्ट्र" }));
    const typed = place("IN", { city: "Mumbai", region: "Maharashtra", postcode: "400001" });
    expect(readPlace(india, typed)).toEqual({ place: { ...typed, region: "MH" }, mistakes: {} });
  });

  it("offers French region names and accepts Nouvelle-Ecosse without the accent", () => {
    const canada = formOf("CA", "fr");
    expect(canada.regions).toContainEqual(
      expect.objectContaining({ code: "NS", name: "Nouvelle-Écosse" }),
    );
    const typed = place("CA", { city: "Halifax", region: "Nouvelle-Ecosse", postcode: "B3H 4R2" });
    expect(readPlace(canada, typed)).toEqual({ place: { ...typed, region: "NS" }, mistakes: {} });
  });

  it.each(["XX", "constructor"])("offers no form for unknown country %s", (country) => {
    expect(placeForm(country, readerOf("en", {}))).toBeUndefined();
  });
});

describe("address corrections", () => {
  it.each([
    ["GB", "bfpo61", "BFPO61"],
    ["CH", "ch-8001", "8001"],
    ["JP", "1500002", "150-0002"],
    ["US", "22162-1010", "22162-1010"],
    ["US", "221621010", "22162-1010"],
    ["US", "021080009", "02108-0009"],
    ["US", "02108", "02108"],
    ["NL", "1012nx", "1012 NX"],
    ["JP", "JP-150-0002", "150-0002"],
    ["IN", "WRONG400001", null],
    ["IE", "FLAT1234567", null],
    ["GB", "97210", null],
    ["AE", "12345", null],
  ])("reads the %s postcode %j as %j", (country, typed, postcode) => {
    expect(tidyPostcode(formOf(country), typed)).toBe(postcode);
  });

  it("drops a stale city and ZIP when the buyer selects an emirate", () => {
    const typed = place("AE", {
      line1: "7 Palm Road",
      city: "Portland",
      region: "DU",
      postcode: "97210",
    });
    expect(readPlace(formOf("AE"), typed)).toEqual({
      place: { ...typed, city: "", postcode: "" },
      mistakes: {},
    });
  });

  it("does not reuse Georgia as Goa when the buyer switches to India", () => {
    const india = formOf("IN");
    const typed = place("US", { region: "GA", city: "Panaji", postcode: "999999" });
    expect(readPlace(india, typed)).toEqual({
      place: { ...typed, country: "IN", region: "" },
      mistakes: { region: expect.stringMatching(/\S/u) },
    });
    const goa = { ...typed, country: "IN", postcode: "403001" };
    expect(readPlace(india, goa)).toEqual({ place: goa, mistakes: {} });
  });

  it.each([
    [
      "US",
      { line1: "", city: "Portland", region: "Oregano", postcode: "9721" },
      {
        line1: expect.stringMatching(/\S/u),
        region: expect.stringMatching(/\S/u),
      },
    ],
    ["IN", { city: "Pune", postcode: "4000" }, {}],
    ["MU", { city: "Port Mathurin", postcode: "R310" }, {}],
  ] as const)(
    "keeps the %s input and flags only fields the buyer must correct",
    (country, fields, mistakes) => {
      const typed = place(country, fields);
      const form = formOf(country);
      assert.isNotNull(form.postcode);
      expect(readPlace(form, typed)).toEqual({
        place: typed,
        mistakes: { ...mistakes, postcode: expect.stringContaining(form.postcode.example) },
      });
    },
  );

  it("reports an unknown country before checking local fields", () => {
    const result = readAnywhere(place("XX", { city: "Leeds", postcode: "LS6 1AH" }));
    expect(result.wrong.map(({ part }) => part)).toEqual(["country"]);
  });
});

it("lists all five store markets as destinations", () => {
  expect(countries).toEqual(expect.arrayContaining(["MU", "IN", "AU", "GB", "US"]));
});

it("offers a street, usable postcode examples and distinct regions in every destination", () => {
  const problems: string[] = [];
  for (const [country, language] of [
    ...countries.map((country) => [country, "en"] as const),
    ["CA", "fr"],
    ["IN", "hi"],
    ["AE", "ar"],
    ["HK", "zh"],
  ] as const) {
    const form = formOf(country, language);
    if (!form.rows.flat().includes("line1")) problems.push(`${country} has no street field`);
    const names = form.regions.map(({ name }) => name);
    if (new Set(names).size !== names.length)
      problems.push(`${country} repeats a region name in ${language}`);
    if (!form.postcode) continue;
    const { example } = form.postcode;
    const result = readPlace(form, place(country, { postcode: example }));
    if (result.mistakes.postcode || result.place.postcode !== example)
      problems.push(`${country} does not accept ${example}`);
  }
  expect(problems).toEqual([]);
});
