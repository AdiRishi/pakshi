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

export type CodeProblem =
  | { readonly is: "unknown" }
  | { readonly is: "not_yet"; readonly from: number }
  | { readonly is: "over" }
  | { readonly is: "used_up" }
  | { readonly is: "too_little"; readonly least: number };

/** Why a code takes nothing off an order, or `null` if it does. */
export function problemOf(code: Code | null, subtotal: number, now: number): CodeProblem | null {
  if (!code) return { is: "unknown" };
  if (code.from !== null && now < code.from) return { is: "not_yet", from: code.from };
  if (code.until !== null && now >= code.until) return { is: "over" };
  if (code.most !== null && code.used >= code.most) return { is: "used_up" };
  if (subtotal < code.least) return { is: "too_little", least: code.least };
  return null;
}

/** People type a code in any way. */
export const nameOfCode = (typed: string) => typed.trim().toUpperCase();
