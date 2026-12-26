import { useQuery, useQueryClient } from "@tanstack/react-query";

import { ask, type Answer } from "../../api.ts";
import { wayOf } from "../../lists/way.ts";
import type { Order } from "../data.ts";

/** What the address of an order ends with. Only one that nobody has paid has no number yet. */
export const nameOf = ({ id, number }: Pick<Order, "id" | "number">) => number ?? id;

/** Whether an order, or a part of it, is still in the shop. */
export const isStillHere = ({ status }: Pick<Order, "status">) =>
  status === "to_send" || status === "part_sent" || status === "to_collect" || status === "ready";

/** So many of those that wait are enough to go on with. */
const some = 100;

/**
 * The orders beside this one in the list that somebody came from.
 * Whoever opened it in another way goes through the queue that it is in.
 */
export function useQueue(order: Order) {
  const isSent = order.status === "to_send" || order.status === "part_sent";
  const show = isSent ? "to_send" : "to_collect";
  const client = useQueryClient();
  const queue = ask("orders.list", { show, search: null, cursor: null, limit: some });
  const { data } = useQuery({ ...queue, enabled: isStillHere(order) });
  const namesOf = ({ items }: Answer<"orders.list">) =>
    items.filter(({ status }) => status !== "ready").map(nameOf);
  const name = nameOf(order);
  const way = wayOf("orders.list")?.ids ?? [];
  const all = way.includes(name) ? way : data ? namesOf(data) : [];
  const at = all.indexOf(name);
  const others = [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))];
  return {
    previous: all[at - 1],
    next: at < 0 ? undefined : all[at + 1],
    /**
     * Asks which one waits next, because a colleague may pack from the same queue. Behind the last one,
     * whoever was left out before comes again.
     */
    findNext: async () => {
      try {
        const waiting = namesOf(await client.query({ ...queue, staleTime: 1000 }));
        return others.find((one) => one !== name && waiting.includes(one));
      } catch {
        // This order is sent all the same, and the list says so with the way back.
        return undefined;
      }
    },
  };
}
