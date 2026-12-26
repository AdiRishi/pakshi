import { nameOfThing } from "@repo/definition/values";

import type { Shortage } from "../stock/allocation.ts";
import { expectedOn, type SayToBuyers } from "../texts/index.ts";
import type { LineRow } from "./rows.ts";

export const stockForBuyer = (stock: Shortage) => ({
  ...stock,
  comesOn: stock.waiting > stock.late ? stock.comesOn : null,
});

export function stockNotices(
  line: Pick<LineRow, "title" | "options"> & Shortage,
  say: SayToBuyers,
) {
  const { waiting, late, missing, comesOn } = stockForBuyer(line);
  const about = (units: number, message: string) => `${nameOfThing(line)} × ${units}. ${message}`;
  return [
    ...(comesOn ? [about(waiting - late, expectedOn(comesOn, say))] : []),
    ...(late ? [about(late, say("stockLate"))] : []),
    ...(missing ? [about(missing, say("stockUndated"))] : []),
  ];
}
