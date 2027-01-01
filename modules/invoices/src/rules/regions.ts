import { million } from "@repo/definition/numbers";
import { exact, partOf, sumOf } from "@repo/definition/numbers/server";

import type { DocumentLine, Issuer } from "../contract/index.ts";
import { rulesOf } from "./countries.ts";

type Region = Pick<Issuer["place"], "country" | "region">;

/**
 * The parts of a tax by the names that the law gives them between these two places: GST of 18% is CGST
 * and SGST of 9% each inside a state of India, and IGST between two. Most countries have one name.
 */
export function regionalNames(
  parts: readonly { readonly name: string; readonly ppm: number }[],
  from: Region,
  to: Region,
) {
  const { byRegion } = rulesOf(from.country);
  const [tax, ...others] = parts;
  if (!byRegion || !tax || others.length) return parts;
  if (to.country !== from.country || to.region !== from.region)
    return [{ ...tax, name: byRegion.outside }];
  return byRegion.inside(from.region).map((name) => ({ name, ppm: tax.ppm / 2 }));
}

/**
 * A line of an invoice with its tax as one again, as its seller knew it before anybody said where the
 * buyer is. Then `inRegion` can give it the names of another place.
 */
export function asOneTax(line: DocumentLine, country: string): DocumentLine {
  const [tax] = line.taxes;
  if (!tax || !rulesOf(country).byRegion) return line;
  const rate = sumOf(line.taxes.map((one) => one.rate));
  const amount = partOf(line.gross, rate, million + rate);
  const net = exact(line.gross).minus(amount).units;
  const isPlain = line.quantity === 1 && line.discount === 0;
  return {
    ...line,
    unitNet: isPlain ? net : line.unitNet,
    discount: isPlain ? 0 : exact(line.unitNet).times(line.quantity).minus(net).units,
    net,
    taxes: [{ name: tax.name, rate, taxable: net, amount }],
  };
}

/**
 * Gives the tax of a line its `regionalNames`. It works for a line with one tax, whose seller only knows
 * the whole rate. Each part comes from the price with its tax and is rounded by itself, as
 * `documentLine` gets them from a seller that knows both.
 */
export function inRegion(line: DocumentLine, from: Region, to: Region): DocumentLine {
  const [tax, ...others] = line.taxes;
  if (!tax || others.length) return line;
  const [first, second] = regionalNames([{ name: tax.name, ppm: tax.rate }], from, to);
  if (!first) return line;
  if (!second) return { ...line, taxes: [{ ...tax, name: first.name }] };
  const rate = first.ppm;
  const amount = partOf(line.gross, rate, million + tax.rate);
  const net = exact(line.gross).minus(amount, amount).units;
  const isPiece = line.quantity === 1;
  return {
    ...line,
    // One piece costs what its line says. What came off it is the rest.
    unitNet: isPiece && line.discount === 0 ? net : line.unitNet,
    discount: isPiece && line.discount > 0 ? exact(line.unitNet).minus(net).units : line.discount,
    net,
    taxes: [first, second].map(({ name }) => ({ ...tax, name, rate, taxable: net, amount })),
  };
}
