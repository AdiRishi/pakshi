import { useNavigate } from "@tanstack/react-router";

import { wayOf } from "../../lists/way.ts";
import type { Order } from "../data.ts";
import type { Items } from "./counts.tsx";
import { useOrderCall } from "./use-order-call.ts";

export interface StepProps {
  order: Order;
  /** Hears what somebody has chosen for the next parcel, for its slip. */
  onChoose: (items: Items) => void;
  /** Hears whether the field has something that nobody has saved. */
  onType: (isTyping: boolean) => void;
  /** Gives the order that waits next, to go on with. */
  findNext: () => Promise<string | undefined>;
}
type Going = Pick<StepProps, "order" | "findNext">;

interface Done {
  readonly parcel: string;
  readonly at: number;
  /** The booking whose label is on it. */
  readonly label?: string | undefined;
}

/** Goes on with the next order that waits. That page says what was done to this one, with a way back. */
export function useGoOn({ order: { id, number }, findNext }: Going) {
  const navigate = useNavigate();
  return async (done?: Done & { readonly step: "sent" | "ready" }) => {
    const state = done
      ? {
          justDone: { orders: [{ id, name: number ?? id, ...done }], step: done.step, at: done.at },
        }
      : {};
    const next = await findNext();
    await navigate(
      next === undefined
        ? { to: "/orders", search: wayOf("orders.list")?.address ?? { list: "to_send" }, state }
        : { to: "/orders/$order", params: { order: next }, state },
    );
  };
}

interface Parcel {
  readonly items: Items;
  /** Names this parcel, so that nothing goes twice if the first answer gets lost. */
  readonly once: string;
  readonly tracking: string | null;
}

/** A colleague who sent some of the same thing has changed what is left. */
export const withCounts = (order: Order, items: Items) =>
  items.map((item) => ({
    ...item,
    of: order.lines.find(({ id }) => id === item.line)?.toSend ?? 0,
  }));

/** Says that a parcel was sent, and goes on with the next order. */
export function useSend(props: Going) {
  const { order } = props;
  const call = useOrderCall();
  const goOn = useGoOn(props);
  return async ({ items, once, tracking }: Parcel, onSent: () => { readonly label?: string }) => {
    const at = Date.now();
    const { parcel } = await call("orders.send", {
      id: order.id,
      items: withCounts(order, items),
      once,
      tracking,
      canTakeBack: true,
    });
    await goOn({ parcel, at, step: "sent", ...onSent() });
  };
}
