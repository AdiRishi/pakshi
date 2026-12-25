import { expect, test } from "vitest";

import { documentLine, totalsOfDocument } from "../../src/rules/documents.ts";
import { numbered, taxYear } from "../../src/rules/series.ts";

const kurtas = { id: "kurta", title: "Indigo kurta", unitNet: 142_762, noTax: null };

test("a line of a document says net, tax and gross of the pieces that moved", () => {
  const taxes = [
    { name: "CGST", ppm: 25_000, base: 269_820, amount: 6_424 },
    { name: "SGST", ppm: 25_000, base: 269_820, amount: 6_424 },
  ];
  const withTax = documentLine(kurtas, { units: 2, value: 269_820, taxes }, true);
  expect([withTax.net, withTax.gross, withTax.quantity]).toEqual([256_972, 269_820, 2]);
  const onTop = documentLine(kurtas, { units: 2, value: 256_972, taxes }, false);
  expect([onTop.net, onTop.gross]).toEqual([256_972, 269_820]);
  const jacket = { name: "CGST", ppm: 90_000, base: 314_910, amount: 24_019 };
  const second = documentLine(
    { ...kurtas, id: "jacket" },
    { units: 1, value: 314_910, taxes: [jacket] },
    true,
  );
  expect(totalsOfDocument([withTax, second])).toEqual({
    net: 547_863,
    tax: [taxes[0], taxes[1], jacket],
    gross: 584_730,
  });
});

test("numbers go up by one, in the series of the tax year", () => {
  const first = numbered({ key: "rj:invoice:2026-27", prefix: "RJ/26-27/", width: 6, next: 41 });
  expect([first.number, first.series.next]).toEqual(["RJ/26-27/000041", 42]);
  expect(first.number.length).toBeLessThanOrEqual(16);
  expect([taxYear("2027-03-31", 4), taxYear("2027-04-01", 4), taxYear("2027-04-01", 1)]).toEqual([
    "2026-27",
    "2027-28",
    "2027",
  ]);
});
