import { expect, it } from "vitest";

import { addressLines } from "../../src/values/parcel.ts";

const home = { line1: "1 Mill Street", line2: "", region: "" };

it.each([
  ["GB", "Leeds", "LS1 1AA", ["1 Mill Street", "Leeds", "LS1 1AA", "United Kingdom"]],
  ["IE", "Dublin 2", "D02 X285", ["1 Mill Street", "Dublin 2", "D02 X285", "Ireland"]],
  ["FR", "Lyon", "69001", ["1 Mill Street", "69001 Lyon", "France"]],
])("writes an address as the post in %s wants it", (country, city, postcode, lines) => {
  expect(addressLines({ ...home, country, city, postcode }, "en-GB")).toEqual(lines);
});
