import { expect, test } from "vitest";

import { withName } from "../../src/page/words.ts";
import { documentLine, totalsOf } from "../../src/rules/documents.ts";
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
