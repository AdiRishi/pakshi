/**
 * How values cross between the site and the Runtime. Both sides speak JSON, and what JSON can't say
 * is an object with one key that starts with `$`.
 */
export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

export type WireDate = { readonly $date: string };
/** Smallest units of the currency, such as pence, and its code. */
export type WireMoney = { readonly $money: readonly [minor: number, currency: string] };
/** Stands for a file that travels beside the JSON, by its place in the request. */
export type WireFile = { readonly $file: number };

export const wireDate = (date: Date): WireDate => ({ $date: date.toISOString() });
export const wireMoney = (minor: number, currency: string): WireMoney => ({
  $money: [minor, currency],
});

/** The number of decimals that people use for a currency. */
export function decimalsOf(currency: string) {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}
