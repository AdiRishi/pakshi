import { expect, test } from "vitest";

import { withName } from "../../src/page/words.ts";
import { creditPart, documentLine, lessCredit, totalsOf } from "../../src/rules/index.ts";
import { inRegion } from "../../src/rules/regions.ts";
import { numberOf, prefixOf } from "../../src/rules/series.ts";

const said = { detail: "", code: null, unit: null, noTax: null };

/** Two rates on one delivery of £3.95, as it is shared between a jacket and wellies. */
test("a document says for each rate what the tax was worked out from", () => {
  const vat = { name: "VAT", ppm: 200_000, of: 200_000 };
  const zero = { name: "VAT", ppm: 0, of: 0 };
  const jacket = documentLine(
    { ...said, source: "jacket", title: "Waterproof jacket", unitNet: 7000, isDiscounted: false },
    { units: 1, value: 8400, taxes: [{ ...vat, base: 8400, amount: 1400 }] },
    true,
  );
  const wellies = documentLine(
    { ...said, source: "wellies", title: "Child's wellies", unitNet: 1800, isDiscounted: false },
    { units: 2, value: 3600, taxes: [{ ...zero, base: 3600, amount: 0 }] },
    true,
  );
  const delivery = documentLine(
    { ...said, source: "delivery", title: "Delivery", unitNet: 349, isDiscounted: false },
    {
      units: 1,
      value: 395,
      taxes: [
        { ...vat, base: 277, amount: 46 },
        { ...zero, base: 118, amount: 0 },
      ],
    },
    true,
  );
  expect(totalsOf([jacket, wellies, delivery])).toEqual({
    net: 10_949,
    taxes: [
      { name: "VAT", rate: 200_000, taxable: 7231, amount: 1446 },
      { name: "VAT", rate: 0, taxable: 3718, amount: 0 },
    ],
    gross: 12_395,
  });
});

test("a line says what came off it, and a rounding isn't a discount", () => {
  const taxes = ["CGST", "SGST"].map((name) => ({
    name,
    ppm: 25_000,
    of: 50_000,
    base: 269_820,
    amount: 6424,
  }));
  const kurtas = { ...said, source: "kurta", title: "Indigo kurta", unitNet: 142_762 };
  const moved = { units: 2, value: 269_820, taxes };
  expect(documentLine({ ...kurtas, isDiscounted: true }, moved, true)).toMatchObject({
    net: 256_972,
    discount: 28_552,
    gross: 269_820,
    taxes: [{ taxable: 256_972 }, { taxable: 256_972 }],
  });
  const three = { units: 3, value: 1000, taxes: [] };
  expect(
    documentLine({ ...kurtas, unitNet: 334, noTax: "export", isDiscounted: false }, three, false),
  ).toMatchObject({ net: 1000, discount: 0 });
});

test("a number has the tax year in which it was given", () => {
  const india = (day: string) => numberOf(prefixOf("RJ/{year}/I", day, 4), 41, 5);
  expect([india("2027-03-31"), india("2027-04-01")]).toEqual([
    "RJ/26-27/I00041",
    "RJ/27-28/I00041",
  ]);
  expect(prefixOf("INV-{year}-", "2027-04-01", 1)).toBe("INV-2027-");
});

test("a number that begins with its own name says it once", () => {
  expect(withName("VAT", "VAT20456789")).toBe("VAT20456789");
  expect(withName("VAT", "GB123456789")).toBe("VAT GB123456789");
});

/** A ticket of ₹500 with 18% in the price, worked out by hand: 50,000 × 9 ÷ 118 = 3,813.56. */
const ticket = documentLine(
  { ...said, source: "all", title: "Ticket", unitNet: 42_373, isDiscounted: false },
  {
    units: 1,
    value: 50_000,
    taxes: [{ name: "GST (18%)", ppm: 180_000, of: 180_000, base: 50_000, amount: 7627 }],
  },
  true,
);

test("in India, each half of the tax comes from the price, and one piece costs what its line says", () => {
  const from = { country: "IN", region: "RJ" };
  expect(inRegion(ticket, from, from)).toMatchObject({
    unitNet: 42_372,
    net: 42_372,
    gross: 50_000,
    taxes: [
      { name: "CGST", rate: 90_000, of: 180_000, taxable: 42_372, amount: 3814 },
      { name: "SGST", rate: 90_000, of: 180_000, taxable: 42_372, amount: 3814 },
    ],
  });
  expect(inRegion(ticket, from, { country: "IN", region: "MH" })).toMatchObject({
    net: 42_373,
    taxes: [{ name: "IGST", rate: 180_000, amount: 7627 }],
  });
});

test("the tax of a Union territory without an assembly has its own name", () => {
  const namesIn = (region: string) => {
    const place = { country: "IN", region };
    return inRegion(ticket, place, place).taxes.map(({ name }) => name);
  };
  expect([namesIn("CH"), namesIn("DL")]).toEqual([
    ["CGST", "UTGST"],
    ["CGST", "SGST"],
  ]);
});

test("credits the same federal tax separately at each combined rate", () => {
  const delivery = documentLine(
    { ...said, source: "delivery", title: "Delivery", unitNet: 3000, isDiscounted: false },
    {
      units: 1,
      value: 3290,
      taxes: [
        { name: "GST", ppm: 50_000, of: 50_000, base: 1050, amount: 50 },
        { name: "GST", ppm: 50_000, of: 120_000, base: 2240, amount: 100 },
        { name: "PST", ppm: 70_000, of: 120_000, base: 2240, amount: 140 },
      ],
    },
    true,
  );
  const left = lessCredit(delivery, creditPart(delivery, 1645));
  expect(left.taxes).toEqual([
    { name: "GST", rate: 50_000, of: 50_000, taxable: 500, amount: 25 },
    { name: "GST", rate: 50_000, of: 120_000, taxable: 1000, amount: 50 },
    { name: "PST", rate: 70_000, of: 120_000, taxable: 1000, amount: 70 },
  ]);
});
