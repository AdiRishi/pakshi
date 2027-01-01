import { decide, type Decision, type Outcome } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type RefObject } from "react";

import { api, type Call, type Question } from "../../api.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { isStillOpen, useRecorded, useRefreshOnLeaving } from "../../mutations/use-recorded.ts";
import type { Order } from "../data.ts";

type OrderCall = Extract<Call, `orders.${string}`>;
type Step = {
  [Name in OrderCall]: Question<Name> extends { readonly id: string } ? Name : never;
}[OrderCall];

const ours = new Set<string>();
/** Whether this tab is changing an order now, and no colleague. */
export const isOurs = (id: string) => ours.has(id);

/**
 * Gives a function that does something to an order and reads everything again. It does so after a refusal
 * too, because a colleague was faster then and the page shows an old state.
 */
export function useOrderCall() {
  const client = useQueryClient();
  return async <Name extends Step>(call: Name, input: Question<Name>) => {
    ours.add(input.id);
    try {
      return await api.call(call, input);
    } finally {
      await refreshShopAndMoney(client);
      letGo(input.id);
    }
  };
}
/** The page draws what is new a moment after it has read that. */
const letGo = (id: string) => setTimeout(() => ours.delete(id), 1000);

type Sending<Value, Typed> = (decision: Decision<Typed>) => Promise<Outcome<Value, Typed>>;

/**
 * Sends a decision about an order. Without an answer, nothing is read again, because the page would then
 * go on from a change that staff haven't heard of, and leave them no way to ask.
 */
function useSending(id: string) {
  const client = useQueryClient();
  return async <Value, Typed>(decision: Decision<Typed>, send: Sending<Value, Typed>) => {
    ours.add(id);
    const outcome = await send(decision);
    if (outcome.status === "busy") return outcome;
    if (!isStillOpen(outcome)) await refreshShopAndMoney(client);
    letGo(id);
    return outcome;
  };
}

/** One decision of a dialog about an order. */
export function useOrderDecision(id: string) {
  const sending = useSending(id);
  const { decision, settled } = useRecorded(refreshShopAndMoney);
  return {
    settled,
    run: <Value>(send: Sending<Value, void>) => sending(decision, send),
  };
}

/** What the returns page shows: its address, and the target that staff decide about there. */
export interface Place {
  readonly here: string;
  readonly name: string | undefined;
}

/** What a step of the returns page does with the decision about its own target. */
export interface OrderDecision<Typed> {
  /** What got no answer. It may be saved, or arrive later, also after another try was refused. */
  readonly unanswered: readonly Typed[];
  /** The last try, while nothing has answered since. A step that opens again goes on from that. */
  readonly interrupted: Typed | undefined;
  /** Whether staff still look at this step, so that its answer may lead them on or tell them something. */
  readonly isShown: () => boolean;
  /** Sends it, and then does `after` while the step is still there. */
  readonly run: <Value, Done>(
    send: Sending<Value, Typed>,
    after: (outcome: Outcome<Value, Typed>) => Done | Promise<Done>,
  ) => Promise<Done>;
}

/**
 * The decisions of one kind about the targets of an order, such as the refund of each inspection. An
 * answer that is missing for one says nothing about another, so each has a key of its own.
 */
export function useOrderDecisions<Typed>(id: string, shown: RefObject<Place | undefined>) {
  const sending = useSending(id);
  const [decisions] = useState(() => new Map<string, Decision<Typed>>());
  /**
   * The order as it was when staff sent something that got no answer, by its target. The change
   * may be in the order by now, and then the step would be gone before they can ask what became of it.
   */
  const [held, setHeld] = useState<ReadonlyMap<string, Order>>(new Map());
  useRefreshOnLeaving(refreshShopAndMoney, () => decisions.values());

  return {
    held,
    about: (target: string, order: Order, place: Place): OrderDecision<Typed> => ({
      get unanswered() {
        return decisions.get(target)?.unanswered ?? [];
      },
      get interrupted() {
        return held.has(target) ? decisions.get(target)?.unanswered.at(-1) : undefined;
      },
      isShown: () => {
        const now = shown.current;
        return now !== undefined && (now.here === place.here || now.name === place.name);
      },
      run: async (send, after) => {
        const decision = decisions.get(target) ?? decide<Typed>(api);
        decisions.set(target, decision);
        setHeld((now) => (now.has(target) ? now : new Map([...now, [target, order]])));
        const outcome = await sending(decision, send);
        try {
          return await after(outcome);
        } finally {
          // Any other refusal is about the order of now, so the step goes on from that. The key stays.
          if (outcome.status !== "busy" && !isStillOpen(outcome))
            setHeld((now) => new Map([...now].filter(([one]) => one !== target)));
        }
      },
    }),
  };
}
