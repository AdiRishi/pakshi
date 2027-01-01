import { fromWire } from "@repo/definition/numbers/server";

import type { OpenedOrder } from "../contract/index.ts";
import { isStranded } from "../orders/parcels.ts";

type Known = Omit<OpenedOrder, "news" | "toCome">;

/** What still has to leave the shop. What was in a parcel that got lost waits for staff first. */
export const toComeOf = ({ lines, parcels }: Known) =>
  lines.flatMap(({ id, title, options, quantity, cancelled, sent }) => {
    const undecided = parcels
      .filter(({ isUndecided }) => isUndecided)
      .flatMap(({ things }) => things.filter(({ line }) => line === id))
      .reduce((sum, thing) => sum + thing.quantity, 0);
    const left = quantity - cancelled - sent - undecided;
    return left > 0 ? [{ line: id, title, options, quantity: left }] : [];
  });

/** What matters now to whoever opens the page of an order. */
export function newsOf(order: Known, toCome: OpenedOrder["toCome"]): OpenedOrder["news"] {
  if (order.held) return "held";
  const { status, toPay, collect, total, refunded, goingBack } = order;
  const out = order.parcels.filter((parcel) => !isStranded(parcel));
  const isAllThere = out.every(({ state }) => state === "delivered");
  const back = fromWire(refunded).plus(fromWire(goingBack));
  switch (status) {
    case "unpaid":
      return toPay ? "to_pay" : "paying";
    case "part_sent":
      if (!out.length) return "not_arrived";
      return isAllThere ? "part_arrived" : "part_sent";
    case "sent":
      // Until the courier has tried again, nothing is on its way.
      return out.some(({ state }) => state === "sent") ? "sent" : "not_arrived";
    case "not_delivered":
      return "not_arrived";
    case "delivered":
      return "arrived";
    case "placed":
      return order.parcels.length ? "again" : "placed";
    case "paid":
      if ((back.units > 0 && back.compare(fromWire(total)) >= 0) || !toCome.length)
        return "nothing";
      if (order.parcels.length) return "again";
      return collect?.isReady ? "ready" : "thanks";
    default:
      return status;
  }
}
