import { sumOf } from "@repo/definition/numbers/server";

import type { TakenBack } from "../provider/index.ts";

/** How much of a payment the owner doesn't have any more. A dispute that they won brought it back. */
export const goneIn = (all: readonly TakenBack[]) =>
  sumOf(all.filter(({ decided }) => decided !== "won").map(({ amount }) => amount.minorUnits));
