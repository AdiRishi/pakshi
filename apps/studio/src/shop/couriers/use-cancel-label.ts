import { toast, type DoAction } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useMoney } from "../../money/names.ts";
import type { Order } from "../data.ts";
import { useOrderCall } from "../orders/use-order-call.ts";
import { nameOf } from "../orders/use-queue.ts";
import type { Booking } from "./data.ts";
import { words } from "./words.ts";

/** Gives the label of a booking back. One whose parcel was sent is taken back first. */
export function useCancelLabel(order: Order) {
  const text = useWords(words);
  const money = useMoney();
  const call = useOrderCall();
  const client = useQueryClient();
  return ({ id, courier, price, parcel: number }: Booking): DoAction => {
    const parcel = order.parcels.find((one) => one.number === number);
    return {
      label: text.cancel,
      asks: {
        kind: "stop",
        question: text.cancelTitle(nameOf(order)),
        consequence: [
          parcel && text.cancelSent(nameOf(order)),
          text.cancelWhy(courier, money(price)),
          parcel?.toldAt != null && text.cancelTold(order.buyer.name),
        ]
          .filter(Boolean)
          .join(" "),
        confirm: text.cancelConfirm,
      },
      onAction: async () => {
        if (parcel)
          await call("orders.step_back", { id: order.id, parcel: parcel.id, from: "sent" });
        try {
          await api.call("couriers.cancel", { id });
        } finally {
          await refreshShopAndMoney(client);
        }
        toast.success(text.isCancelled);
      },
    };
  };
}
