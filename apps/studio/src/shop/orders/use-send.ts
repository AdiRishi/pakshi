import { askAndRun, toast } from "@repo/ui";
import { useNavigate } from "@tanstack/react-router";

import { useWords } from "../../i18n/words.ts";
import { wayOf } from "../../lists/way.ts";
import { atFields } from "../../saving/refused.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import type { Chosen, Items } from "./counts.tsx";
import { packingWords } from "./packing-words.ts";
import { contentsOf } from "./pieces.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

export interface StepProps {
  order: Order;
  /** The next parcel, shared by the slip, manual handover and label booking. */
  counts: Chosen;
  onChoose: (counts: Chosen) => void;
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
    const way = wayOf("orders.list");
    await navigate(
      next === undefined
        ? {
            to: "/orders",
            search: way?.address ?? { list: done?.step === "ready" ? "to_collect" : "to_send" },
            state: { ...state, listKey: way?.key },
          }
        : { to: "/orders/$order", params: { order: next }, state },
    );
  };
}

/** A colleague who sent some of the same thing has changed what is left. */
export const withCounts = (order: Order, items: Items) =>
  items.map((item) => ({
    ...item,
    of: order.lines.find(({ id }) => id === item.line)?.toSend ?? 0,
  }));

export function handover(order: Order, items: Items, tracking: string | null, once: string) {
  return {
    id: order.id,
    revision: order.revision,
    items: withCounts(order, items),
    once,
    tracking,
    canTakeBack: true,
  };
}

export function useSend(props: Going) {
  const { order } = props;
  const call = useOrderCall();
  const goOn = useGoOn(props);
  const text = useWords(packingWords);
  const { tracking: title, noTracking } = useWords(words);
  const describe = useThings();
  return async (request: ReturnType<typeof handover>, label?: string) => {
    const { items, tracking } = request;
    const { inside, left } = contentsOf(order, items);
    const number =
      order.parcels.find((one) => one.state === "packed")?.number ??
      (order.parcels.at(-1)?.number ?? 0) + 1;
    const keepOpen = left.length > 0 || order.status === "part_sent";
    let problem: Awaited<ReturnType<typeof atFields>> | null = null;
    const consequence = [
      `${describe(inside)}.`,
      tracking ? `${title}: ${tracking}.` : noTracking,
      left.length && `${text.left}: ${describe(left)}.`,
      text.notify,
    ]
      .filter(Boolean)
      .join(" ");
    await askAndRun(
      {
        kind: "send",
        question: text.collected(number),
        consequence,
        confirm: text.sent(number),
      },
      async () => {
        problem = await atFields(async () => {
          const at = Date.now();
          const { parcel } = await call("orders.send", request);
          if (keepOpen) toast.success(text.sentPart(number));
          else await goOn({ parcel, at, step: "sent", label });
        });
      },
    );
    if (problem === undefined && keepOpen) focusPackingPage();
    return problem === null ? {} : problem;
  };
}

export function focusPackingPage() {
  const heading = document.querySelector("main h1");
  if (heading instanceof HTMLElement) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}
