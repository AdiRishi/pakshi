import type { DocumentLine, Issuer } from "../contract/index.ts";
import { rulesOf } from "./countries.ts";

/**
 * Gives the tax of a line the names that it has between these two places: GST of 18% is CGST and SGST
 * of 9% each inside a state of India, and IGST between two. The two parts are always equal, so an odd
 * amount is rounded and the price without tax makes up for it.
 */
export function inRegion(
  line: DocumentLine,
  from: Issuer["place"],
  to: { readonly country: string; readonly region: string },
): DocumentLine {
  const { byRegion } = rulesOf(from.country);
  const tax = line.taxes.find(({ name }) => name === byRegion?.name);
  if (!byRegion || !tax) return line;
  const others = line.taxes.filter((one) => one !== tax);
  if (to.country !== from.country || to.region !== from.region)
    return { ...line, taxes: [...others, { ...tax, name: byRegion.outside }] };
  const amount = Math.round(tax.amount / 2);
  const more = tax.amount - 2 * amount;
  const half = { rate: tax.rate / 2, taxable: tax.taxable + more, amount };
  return {
    ...line,
    net: line.net + more,
    taxes: [...others, ...byRegion.inside.map((name) => ({ name, ...half }))],
  };
}
