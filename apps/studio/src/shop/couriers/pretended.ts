import { api, type Answer, type Question } from "../../api.ts";
import type { Order } from "../data.ts";
import type { Items } from "../orders/counts.tsx";

/**
 * What the screens of the couriers need and the server doesn't answer yet. This browser keeps it. Once
 * the operations give it, `data.ts` takes their answers as they are, and this file goes.
 */

export interface UsualBox {
  readonly id: string;
  readonly name: string;
  /** In centimetres, on the outside. */
  readonly length: number;
  readonly width: number;
  readonly height: number;
  /** Of the empty box, with what is around the things. */
  readonly grams: number;
}

interface Booked {
  readonly order: string;
  readonly delivery: string;
  readonly service: string;
  readonly items: Items;
}

/** How a courier is connected, as `money.providers` says it of a provider. */
type Standing = "ready" | "test" | "missing" | "refused" | "unclear" | "pretend";

/** What a courier last said about a parcel. */
export interface Said {
  readonly state: "waiting" | "sent" | "refused" | "delivered" | "back" | "lost";
  readonly at: number;
}

const read = <Value>(name: string, nothing: Value): Value =>
  JSON.parse(localStorage.getItem(`pretended.${name}`) ?? "null") ?? nothing;
const keep = <Value>(name: string, value: Value) =>
  localStorage.setItem(`pretended.${name}`, JSON.stringify(value));

const boxes = () => read<readonly UsualBox[]>("boxes", []);
const booked = () => read<Readonly<Record<string, Booked>>>("booked", {});

const standingOf = (missing: number): Standing => (missing ? "missing" : "ready");
const saidOf = (): Said | null => null;

/** For `couriers.all`: `boxes`, and of each courier its `state` and where it sends its messages. */
export const withBoxes = (answer: Answer<"couriers.all">) => ({
  boxes: boxes(),
  ...answer,
  couriers: answer.couriers.map((courier) => ({
    state: standingOf(courier.missing.length),
    noticesTo: `${location.origin}/pakshi/couriers/${courier.id}`,
    ...courier,
  })),
});

/** `couriers.save` instead of `couriers.save_sender`: the sender and the boxes in one call. */
export async function saveSending(
  input: Question<"couriers.save_sender"> & { readonly boxes: readonly UsualBox[] },
) {
  await api.call("couriers.save_sender", { sender: input.sender });
  keep("boxes", input.boxes);
}

/**
 * For `couriers.of_order`: what a piece of each line weighs, the service that was booked last for the same
 * way of delivery, and of each booking its `items` and what the courier `said` last.
 */
export function withPieces(order: Order, answer: Answer<"couriers.of_order">) {
  const pieces = order.lines.reduce((sum, { toSend }) => sum + toSend, 0);
  const all = Object.values(booked());
  const weights: Readonly<Record<string, number | null>> = Object.fromEntries(
    order.lines.map(({ id }) => [id, answer.grams === null ? null : answer.grams / pieces]),
  );
  return {
    weights,
    usual: all.findLast(({ delivery }) => delivery === order.delivery)?.service ?? null,
    ...answer,
    bookings: answer.bookings.map((booking) => ({
      items: booked()[booking.id]?.items ?? null,
      said: saidOf(),
      ...booking,
      // The server says it only of a label that waits. One that was sent has to be taken back first.
      canCancel: booking.canCancel || (booking.state === "booked" && booking.parcel !== null),
    })),
  };
}

/** `couriers.book` keeps what is in the parcel. */
export const keepBooked = (id: string, one: Booked) => keep("booked", { ...booked(), [id]: one });

/** For `orders.list`: `label`, which says of an order whether one waits for its parcel. */
export async function labelOf(order: string) {
  if (!Object.values(booked()).some((one) => one.order === order)) return null;
  const { bookings } = await api.call("couriers.of_order", { order });
  const state = bookings.find(({ parcel }) => parcel === null)?.state;
  return state === "asked" || state === "booked" ? state : null;
}
