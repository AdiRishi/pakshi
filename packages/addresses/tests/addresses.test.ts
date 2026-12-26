import { readerOf } from "@repo/definition/texts";
import { describe, expect, it } from "vitest";

import { type Place, readPlace, regionsAt, tidyPostcode } from "../src/index.ts";
import { addressLines, countries, placeForm } from "../src/world.ts";

const formOf = (country: string, language = "en") => {
  const form = placeForm(country, readerOf(language, {}));
  if (!form) throw new Error(`There is no ${country}.`);
  return form;
};
const place = (country: string, parts: Partial<Place> = {}): Place => ({
  line1: "",
  line2: "",
  city: "",
  region: "",
  postcode: "",
  ...parts,
  country,
});

describe("lines", () => {
  it.each<[string, Partial<Place>, readonly string[]]>([
    ["US", { city: "Portland", region: "OR", postcode: "97210" }, ["Portland, OR 97210"]],
    ["US", { city: "Portland", postcode: "97210" }, ["Portland, 97210"]],
    ["IN", { city: "Mumbai", region: "MH", postcode: "400001" }, ["Mumbai 400001", "Maharashtra"]],
    ["AU", { city: "Fitzroy", region: "VIC", postcode: "3065" }, ["Fitzroy VIC 3065"]],
    ["GB", { city: "Leeds", postcode: "LS6 1AH" }, ["Leeds", "LS6 1AH"]],
    ["FR", { city: "Lyon", postcode: "69001" }, ["69001 Lyon"]],
    ["CH", { city: "Zürich", postcode: "8001" }, ["CH-8001 Zürich"]],
    [
      "BR",
      { line2: "Centro", city: "Rio de Janeiro", region: "RJ", postcode: "20040-020" },
      ["Centro", "Rio de Janeiro-RJ", "20040-020"],
    ],
    ["AE", { city: "Marina", region: "DU" }, ["Dubai", "Marina"]],
    ["MU", { city: "Port Louis", region: "PL", postcode: "11213" }, ["Port Louis 11213"]],
    ["ES", { city: "Getafe", region: "M", postcode: "28901" }, ["28901 Getafe Madrid"]],
    ["IT", { city: "Como", region: "CO", postcode: "22100" }, ["22100 Como CO"]],
    ["MZ", { city: "Beira", region: "S", postcode: "2100" }, ["2100 Beira Sofala"]],
    ["IE", { line2: "Flat 4", city: "Dublin", region: "D" }, ["Flat 4", "Dublin", "Co. Dublin"]],
  ])("writes one in %s as the post there does: %j", (country, parts, lines) => {
    expect(addressLines(place(country, { line1: "1 High Street", ...parts }), "en-GB")).toEqual([
      "1 High Street",
      ...lines,
      new Intl.DisplayNames("en-GB", { type: "region" }).of(country),
    ]);
  });

  it("puts the name last in Japan, and first if the address is in Latin letters", () => {
    const tokyo = { region: "13", postcode: "150-0002", name: "Hana" };
    expect(
      addressLines({ ...place("JP", tokyo), line1: "渋谷区渋谷2-21-1", name: "花" }, "ja"),
    ).toEqual(["〒150-0002", "東京都", "渋谷区渋谷2-21-1", "花", "日本"]);
    const latin = place("JP", { ...tokyo, line1: "2-21-1 Shibuya" });
    expect(addressLines({ ...latin, name: "Hana" }, "fr")).toEqual([
      "Hana",
      "2-21-1 Shibuya, Tokyo",
      "150-0002",
      "Japon",
    ]);
  });

  it("writes the region in the script of the address", () => {
    const island = { city: "Central", region: "Hong Kong Island" };
    const chinese = place("HK", { ...island, line1: "皇后大道中1號", city: "中環" });
    expect(addressLines(chinese, "en")[0]).toBe("香港島");
    expect(addressLines(place("HK", { ...island, line1: "1 Queen's Road" }), "en")).toContain(
      "Hong Kong Island",
    );
  });
});

describe("a form", () => {
  it("has the parts of the country, in its order and in the reader's language", () => {
    const india = formOf("IN", "hi");
    expect(india.rows).toEqual([["line1"], ["line2"], ["city", "postcode"], ["region"]]);
    expect(india.labels).toMatchObject({ postcode: "पिन कोड", region: "राज्य" });
    expect(india.regions).toContainEqual(
      expect.objectContaining({ code: "MH", name: "महाराष्ट्र", also: ["Maharashtra"] }),
    );
    expect(formOf("AE")).toMatchObject({ postcode: null, needs: ["line1", "region"] });
    expect(formOf("MU").needs).toEqual(["line1", "city"]);
    expect(formOf("AU").labels.city).toBe("Suburb");
    expect(formOf("US").labels).toMatchObject({ line2: "Apartment, suite or floor", city: "City" });
    expect(formOf("IE").labels.line2).toBe("Flat, floor or building");
    expect(formOf("AE")).toMatchObject({ needsPhone: true, labels: { line2: "Area" } });
    expect(formOf("CA", "fr").regions.map(({ name }) => name)).toContain("Québec");
    expect(formOf("JP", "ja").rows[0]).toEqual(["postcode"]);
    expect(formOf("KR", "ko").rows).toEqual([
      ["region", "city"],
      ["line2"],
      ["line1"],
      ["postcode"],
    ]);
    for (const code of ["XX", "constructor"])
      expect(placeForm(code, readerOf("en", {}))).toBeUndefined();
  });
});

describe("what somebody typed", () => {
  it.each([
    ["GB", "ls61ah", "LS6 1AH"],
    ["GB", "bfpo61", "BFPO61"],
    ["IN", "400 001", "400001"],
    ["IN", "४००००१", "400001"],
    ["CH", "ch-8001", "8001"],
    ["JP", "1500002", "150-0002"],
    ["US", "22162-1010", "22162-1010"],
    ["NL", "1012nx", "1012 NX"],
    ["JP", "JP-150-0002", "150-0002"],
    ["IN", "WRONG400001", null],
    ["IE", "FLAT1234567", null],
    ["IN", "40000", null],
    ["GB", "97210", null],
    ["AE", "12345", null],
  ])("reads the postcode of %s in %j as %j", (country, typed, postcode) => {
    expect(tidyPostcode(formOf(country), typed)).toBe(postcode);
  });

  it("takes the state from the postcode, and leaves it to the buyer where there are several", () => {
    const read = (country: string, postcode: string, region = "") =>
      readPlace(formOf(country), place(country, { line1: "1", city: "X", postcode, region }));
    expect(read("US", "97210")).toMatchObject({ place: { region: "OR" }, mistakes: {} });
    expect(read("IN", "400001").place.region).toBe("MH");
    expect(read("AU", "3065").place.region).toBe("VIC");
    expect(read("AU", "0872").mistakes).toEqual({ region: "Please fill this in." });
    expect(regionsAt(formOf("AU"), "0872").map(({ code }) => code)).toEqual(["NT", "SA", "WA"]);
    expect(read("IN", "110001", "maharashtra")).toMatchObject({
      place: { region: "MH" },
      mistakes: {},
    });
    expect(read("CA", "H3Z 2Y7", "Quebec").place.region).toBe("QC");
  });

  it("keeps nothing that the country doesn't have in its addresses", () => {
    const portland = {
      line1: "2210 Thurman St",
      city: "Portland",
      region: "OR",
      postcode: "97210",
    };
    const { place: dubai } = readPlace(formOf("AE"), place("AE", { ...portland, region: "DU" }));
    expect(dubai).toEqual(place("AE", { line1: "2210 Thurman St", region: "DU" }));
  });

  it("takes a state only together with the country that somebody chose it for", () => {
    const atlanta = { line1: "1 Peachtree St", city: "Atlanta", region: "GA" };
    const goa = readPlace(formOf("IN"), place("IN", { ...atlanta, postcode: "403001" }));
    expect(goa.place.region).toBe("GA");
    const moved = readPlace(formOf("IN"), place("US", { ...atlanta, postcode: "999999" }));
    expect(moved).toMatchObject({ place: { region: "" }, mistakes: { region: expect.anything() } });
  });

  it("says beside each part what is wrong with it, with an example", () => {
    const typed = place("US", { city: "Portland", region: "Oregano", postcode: "9721" });
    expect(readPlace(formOf("US"), typed)).toEqual({
      place: typed,
      mistakes: {
        line1: "Please fill this in.",
        region: "Choose one from the list.",
        postcode: "Check this again. It should look like 95014.",
      },
    });
  });

  it("doesn't ask for a state that the right postcode will fill in", () => {
    const typed = place("IN", { line1: "1", city: "Pune", postcode: "4000" });
    expect(readPlace(formOf("IN"), typed).mistakes).toEqual({
      postcode: "Check this again. It should look like 110034.",
    });
  });
});

it("can read Google's own example of every country, and all of their regions", () => {
  expect(countries.length).toBeGreaterThan(240);
  const forms = countries.map((country) => formOf(country));
  const wrong = forms.flatMap(({ country, postcode, rows, regions }) => {
    // Throws if a beginning isn't a regular expression.
    regionsAt({ regions }, "1");
    const isRead =
      !postcode || tidyPostcode({ country, postcode }, postcode.example) === postcode.example;
    const hasOwnNames = new Set(regions.map(({ name }) => name)).size === regions.length;
    return isRead && hasOwnNames && rows.flat().includes("line1") ? [] : [country];
  });
  expect(wrong).toEqual([]);
});
