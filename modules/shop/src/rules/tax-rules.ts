import { type Calculator, million } from "@repo/definition/numbers";
import type { TaxEntry } from "@repo/invoices/amounts";
import type { AppliedRate } from "@repo/invoices/contract";

export type Rate = Pick<AppliedRate, "parts" | "cheaper">;
export type TaxPart = Rate["parts"][number];

interface Piece {
  readonly value: number;
  readonly quantity: number;
}

/**
 * How a tax is worked out of a price that includes it. An order has the library of the Runtime, and
 * Studio shows an example with the one for pages.
 */
export function taxRules<Decimal>({
  exact,
  partOf,
  sumOf,
}: Pick<Calculator<Decimal>, "exact" | "partOf" | "sumOf">) {
  const wholeOf = (parts: readonly TaxPart[]) => sumOf(parts.map(({ ppm }) => ppm));

  /**
   * The tax that an amount includes. Each part is rounded by itself, so two equal parts are always equal,
   * as CGST and SGST must be. What is left after all parts is the price without tax.
   */
  const taxInside = (amount: number, parts: readonly TaxPart[]): readonly TaxEntry[] => {
    const of = wholeOf(parts);
    return parts.map(({ name, ppm }) => ({
      name,
      ppm,
      of,
      base: amount,
      amount: partOf(amount, ppm, million + of),
    }));
  };

  /** The limit is about the price of a piece without the lower tax, and nothing here is rounded. */
  const partsFor = ({ parts, cheaper }: Rate, { value, quantity }: Piece): readonly TaxPart[] =>
    cheaper &&
    exact(value)
      .times(million)
      .compare(
        exact(cheaper.upTo)
          .times(quantity)
          .times(million + wholeOf(cheaper.parts)),
      ) <= 0
      ? cheaper.parts
      : parts;

  return {
    taxInside,
    partsFor,
    /** The tax in the price of one piece, as an order would have it, and whether the lower rate counts. */
    taxInPiece: (price: number, rate: Rate) => {
      const parts = partsFor(rate, { value: price, quantity: 1 });
      return {
        tax: sumOf(taxInside(price, parts).map(({ amount }) => amount)),
        isLower: parts === rate.cheaper?.parts,
      };
    },
  };
}
