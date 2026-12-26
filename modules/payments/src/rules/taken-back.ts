import type { TakenBack } from "../provider/index.ts";

/** How much of a payment the owner doesn't have any more. A dispute that they won brought it back. */
export const goneIn = (all: readonly TakenBack[]) =>
  all.reduce((sum, { amount, decided }) => (decided === "won" ? sum : sum + amount.minorUnits), 0);
