import { placeForm } from "@repo/addresses/world";
import { readerOf } from "@repo/definition/texts";
import { describe, expect, it } from "vitest";

import { isAmong, readPostcodes } from "../../src/rules/postcodes.ts";
import { reaches, type Zone } from "../../src/rules/zones.ts";

const read = (country: string, typed: string) => {
  const form = placeForm(country, readerOf("en", {}));
  if (!form) throw new Error(`There is no ${country}.`);
  return readPostcodes(form, typed);
};

describe("the postcodes that staff type for a zone", () => {
  it.each([
    ["IN", "400001 to 400099", ["400001", "400050", "400099"], ["400100", "400000"]],
    ["IN", "400001-400099", ["400050"], ["400100"]],
    ["IN", "40", ["400050"], ["410001"]],
    ["GB", "bt", ["BT1 1AA"], ["B1 1AA"]],
    ["GB", "LS1", ["LS1 1AA"], ["LS11 1AA"]],
    ["GB", "W1", ["W1A 1AA"], ["W10 5AA"]],
    ["GB", "IV1 – IV28", ["IV2 3AA", "IV28 1AA"], ["IV40 8AA", "V1 1AA"]],
    ["GB", "ls11aa", ["LS1 1AA"], ["LS1 1AB"]],
    ["US", "97201 à 97299", ["97210", "97210-1234"], ["97300"]],
    ["FR", "20", ["20090"], ["12000"]],
    ["CA", "K1A - K1C", ["K1B 0B1"], ["K2A 0B1"]],
    // With a hyphen of its own, one postcode isn't a range.
    ["PT", "1000-001", ["1000-001"], ["1000-002"]],
    ["PT", "1000-001 - 1999-999", ["1500-100"], ["2000-001"]],
  ])("in %s, %s is %j and not %j", (country, typed, are, arent) => {
    const kept = read(country, typed) ?? "";
    // It is the same once more, because staff save what they were shown.
    expect(read(country, kept)).toBe(kept);
    expect([...are, ...arent].filter((postcode) => isAmong(postcode, kept))).toEqual(are);
  });

  it.each([
    ["IN", "Mumbai"],
    ["IN", "4000011"],
    ["IN", "400099 to 400001"],
    ["IN", "400 to 400099"],
    ["GB", "IV63 to KW1"],
    ["GB", "£"],
    ["AE", "12345"],
  ])("in %s, %s isn't any", (country, typed) => {
    expect(read(country, typed)).toBeNull();
  });
});

const zone = (zone: Partial<Zone>): Zone => ({
  countries: ["GB"],
  regions: [],
  postcodes: [],
  ...zone,
});
const zones = new Map([
  ["highlands", zone({ postcodes: ["IV1 - IV63", "KW"] })],
  ["south", zone({ countries: ["IN"], regions: ["KL", "TN"], postcodes: ["560"] })],
  ["union", zone({ countries: ["FR", "IE"] })],
]);

it.each([
  ["a whole country", ["GB"], [], { country: "GB", postcode: "" }, "yes"],
  ["another country", ["GB"], [], { country: "IE" }, "no"],
  ["a zone of countries", ["union"], [], { country: "IE" }, "yes"],
  ["a state", ["south"], [], { country: "IN", region: "KL", postcode: "682001" }, "yes"],
  ["a postcode beside the states", ["south"], [], { country: "IN", postcode: "560001" }, "yes"],
  ["elsewhere there", ["south"], [], { country: "IN", region: "DL", postcode: "110001" }, "no"],
  ["before they say where", ["south"], [], { country: "IN" }, "unknown"],
  ["what is left out", ["GB"], ["highlands"], { country: "GB", postcode: "IV2 3AA" }, "no"],
  ["the rest of it", ["GB"], ["highlands"], { country: "GB", postcode: "LS1 1AA" }, "yes"],
  ["the rest before they say where", ["GB"], ["highlands"], { country: "GB" }, "yes"],
])("knows whether a delivery reaches %s", (_, goesTo, notTo, to, answer) => {
  expect(reaches({ goesTo, notTo }, zones, { region: "", postcode: "", ...to })).toBe(answer);
});
