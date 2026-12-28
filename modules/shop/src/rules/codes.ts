import type { Discount } from "./totals.ts";

/** A discount code as staff made it. Times are milliseconds since 1970. */
export interface Code {
  readonly takes: Discount;
  /** What the things have to cost, before the code. */
  readonly least: number;
  readonly from: number | null;
  readonly until: number | null;
  /** How many orders can use it. */
  readonly most: number | null;
  /** How many have, with those that are being paid now. */
  readonly used: number;
}

type NotNow =
  | { readonly is: "not_yet"; readonly from: number }
  | { readonly is: "over" }
  | { readonly is: "used_up" };
export type CodeProblem =
  | NotNow
  | { readonly is: "unknown" }
  | { readonly is: "ineligible" }
  | { readonly is: "too_little"; readonly least: number };

/** Why nobody can use a code now, whatever they buy, or `null` if it works. */
export function whyNotNow({ from, until, most, used }: Code, now: number): NotNow | null {
  if (from !== null && now < from) return { is: "not_yet", from };
  if (until !== null && now >= until) return { is: "over" };
  return most !== null && used >= most ? { is: "used_up" } : null;
}

/** Why a code takes nothing off an order, or `null` if it does. */
export function problemOf(code: Code | null, subtotal: number, now: number): CodeProblem | null {
  if (!code) return { is: "unknown" };
  const least = subtotal < code.least ? { is: "too_little" as const, least: code.least } : null;
  return whyNotNow(code, now) ?? least;
}

/** People type a code in any way. */
export const nameOfCode = (typed: string) => typed.trim().toUpperCase();
