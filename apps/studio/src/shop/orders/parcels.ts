import { api } from "../../api.ts";
import { waitingOf } from "../couriers/data.ts";
import type { ListedOrder } from "../data.ts";
import { chosenOf } from "./counts.tsx";
import { contentsOf, piecesOf } from "./pieces.tsx";
import { inTurns } from "./turns.ts";
import { nameOf } from "./use-queue.ts";
import { handover } from "./use-send.ts";

export interface Parcel {
  readonly id: string;
  readonly name: string;
  readonly revision: number;
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    parcels?: readonly Parcel[];
  }
}

export const toParcel = (order: ListedOrder): Parcel => ({
  id: order.id,
  name: nameOf(order),
  revision: order.revision,
});

async function prepare({ id, name, revision }: Parcel) {
  const order = await api.call("orders.get", { order: name });
  if (
    order.id !== id ||
    order.revision !== revision ||
    (order.status !== "part_sent" && order.status !== "to_send")
  )
    return;
  const booking = waitingOf(await api.call("couriers.of_order", { order: id }));
  if (booking && (booking.state !== "booked" || booking.isForOldAddress)) return;
  const { lines, counts } = piecesOf(order);
  const items = booking?.items ?? chosenOf(lines, counts);
  if (!items.length) return;
  const tracking = booking?.tracking ?? booking?.trackingUrl ?? null;
  const request = handover(order, items, tracking, booking?.id ?? crypto.randomUUID());
  return {
    id,
    name,
    request: { ...request, checkSlip: true },
    buyer: order.buyer.name || order.buyer.email,
    town: order.town,
    service: booking?.service ?? order.delivery,
    booked: Boolean(booking),
    cash: order.isDueAtDoor,
    ...contentsOf(order, items),
  };
}

export type Prepared = NonNullable<Awaited<ReturnType<typeof prepare>>>;

export async function prepareBatch(chosen: readonly Parcel[]) {
  const ready = new Map<string, Prepared>();
  const failed = await inTurns(chosen, async (one) => {
    const row = await prepare(one);
    if (row) ready.set(one.id, row);
  });
  const parcels: Prepared[] = [];
  const blocked = [];
  for (const one of chosen) {
    const parcel = ready.get(one.id);
    if (parcel) parcels.push(parcel);
    else blocked.push({ name: one.name, error: failed.get(one) });
  }
  return { parcels, blocked };
}
