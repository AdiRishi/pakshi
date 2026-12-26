import type { ListedOrder } from "../data.ts";
import { nameOf } from "./use-queue.ts";

/** An order on the page that sends many, with what tells its parcel from the others on the table. */
export interface Parcel {
  readonly id: string;
  readonly name: string;
  readonly buyer: string;
  readonly town: string | null;
  readonly comesOn: string | null;
  readonly missing: number;
}
declare module "@tanstack/react-router" {
  interface HistoryState {
    /** What somebody chose in the list, for the page that sends it. */
    parcels?: readonly Parcel[];
  }
}

export const toParcel = (order: ListedOrder): Parcel => ({
  id: order.id,
  name: nameOf(order),
  buyer: order.buyer.name || order.buyer.email,
  town: order.town,
  missing: order.missing,
  comesOn: order.comesOn,
});
