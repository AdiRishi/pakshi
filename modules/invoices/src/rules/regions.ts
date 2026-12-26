import type { DocumentLine, Issuer } from "../contract/index.ts";
import { rulesOf } from "./countries.ts";
import { partOf } from "./shares.ts";

const million = 1_000_000;

/**
 * Gives the tax of a line the names that it has between these two places: GST of 18% is CGST and SGST
 * of 9% each inside a state of India, and IGST between two. It works for a line with one tax, whose
 * seller only knows the whole rate. Each part comes from the price with its tax and is rounded by
 * itself, as `documentLine` gets them from a seller that knows both.
 */
export function inRegion(
  line: DocumentLine,
  from: Pick<Issuer["place"], "country" | "region">,
  to: { readonly country: string; readonly region: string },
): DocumentLine {
  const { byRegion } = rulesOf(from.country);
  const [tax, ...others] = line.taxes;
  if (!byRegion || !tax || others.length) return line;
  if (to.country !== from.country || to.region !== from.region)
    return { ...line, taxes: [{ ...tax, name: byRegion.outside }] };
  const rate = tax.rate / 2;
  const amount = partOf(line.gross, rate, million + tax.rate);
  const net = line.gross - 2 * amount;
  const isPiece = line.quantity === 1;
  return {
    ...line,
    // One piece costs what its line says. What came off it is the rest.
    unitNet: isPiece && line.discount === 0 ? net : line.unitNet,
    discount: isPiece && line.discount > 0 ? line.unitNet - net : line.discount,
    net,
    taxes: byRegion.inside(from.region).map((name) => ({ name, rate, taxable: net, amount })),
  };
}
