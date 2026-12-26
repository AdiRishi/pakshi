import { Notice, toast } from "@repo/ui";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { useWords } from "../../i18n/words.ts";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

/** A step that somebody has just taken with an order, before they went on to another one. */
interface Done {
  readonly id: string;
  /** What people call the order. */
  readonly name: string;
  readonly step: "sent" | "ready";
}

let last: Done | undefined;
const listeners = new Set<() => void>();
export function setJustDone(done: Done | undefined) {
  last = done;
  for (const changed of listeners) changed();
}
const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
  };
};

/** The buyer hears of a step after half a minute. This goes a little before that. */
const mindChanges = 25_000;

/**
 * Says for some seconds what was sent, with a way back. It stands in the page, because a message above it
 * would cover the number of the order that somebody packs now.
 */
export function JustDone() {
  const text = useWords(words);
  const navigate = useNavigate();
  const call = useOrderCall();
  const done = useSyncExternalStore(subscribe, () => last);
  useEffect(() => {
    if (!done) return undefined;
    const timer = setTimeout(() => setJustDone(undefined), mindChanges);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <output className="block empty:hidden">
      {done && (
        <Notice
          tone="good"
          actions={[
            {
              label: text.takeBack,
              about: text.order(done.name),
              onAction: async () => {
                await call("orders.step_back", { id: done.id, from: done.step });
                setJustDone(undefined);
                toast.success(text.isTakenBack(done.name));
                await navigate({ to: "/orders/$order", params: { order: done.name } });
              },
            },
          ]}
        >
          {done.step === "sent" ? text.isSent(done.name) : text.isReady(done.name)}
        </Notice>
      )}
    </output>
  );
}
