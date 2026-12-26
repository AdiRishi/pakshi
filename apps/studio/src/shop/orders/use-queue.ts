import { useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { wayOf } from "../../lists/way.ts";
import type { Order } from "../data.ts";

/** What the address of an order ends with. Only one that nobody has paid has no number yet. */
export const nameOf = ({ id, number }: Pick<Order, "id" | "number">) => number ?? id;

/** So many of those that wait are enough to go on with. */
const some = 100;

/**
 * The orders beside this one in the list that somebody came from, and the one that waits next after it.
 * Whoever opened it in another way goes through the queue that it is in.
 */
export function useQueue(order: Order) {
  const show = order.status === "to_send" ? "to_send" : "to_collect";
  const isWaiting = ["to_send", "to_collect", "ready"].includes(order.status);
  const { data } = useQuery({
    ...ask("orders.list", { show, search: null, cursor: null, limit: some }),
    enabled: isWaiting,
  });
  const waiting = data?.items.filter(({ status }) => status !== "ready").map(nameOf) ?? [];
  const name = nameOf(order);
  const way = wayOf("orders.list")?.ids ?? [];
  const all = way.includes(name) ? way : waiting;
  const at = all.indexOf(name);
  const others = [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))];
  return {
    previous: all[at - 1],
    next: at < 0 ? undefined : all[at + 1],
    /** Behind the last one, whoever was left out before comes again. */
    waitsNext: others.find((one) => one !== name && waiting.includes(one)),
  };
}
