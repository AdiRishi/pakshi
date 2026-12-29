import { Loaded, NextStep, Notice, StepForm, useForm } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import type { Order } from "../data.ts";
import { chosenOf, type Items } from "./counts.tsx";
import { packingWords } from "./packing-words.ts";
import { Pieces, piecesOf, usePackTitle } from "./pieces.tsx";
import { Tracking } from "./tracking.tsx";
import { useScanOnButton } from "./use-scan-on-button.ts";
import { handover, type StepProps, useSend } from "./use-send.ts";
import { words } from "./words.ts";

interface SendByHandProps extends StepProps {
  otherWay?: ReactNode;
}

/** For whoever has the number of the parcel from somewhere else. */
export function SendByHand({ otherWay, ...props }: SendByHandProps) {
  const { order, onChoose, onType } = props;
  const text = useWords(words);
  const send = useSend(props);
  const pack = useWords(packingWords);
  const { missing, parcels } = order;
  const { lines } = piecesOf(order);
  // Staff took this one back, and it kept what they had typed.
  const before = parcels.find(({ state }) => state === "packed");
  const [once] = useState(() => crypto.randomUUID());
  const form = useForm({
    saved: { tracking: before?.tracking ?? before?.trackingUrl ?? "", counts: props.counts },
    check: ({ counts }) => ({ counts: chosenOf(lines, counts).length ? undefined : text.nothing }),
    save: ({ tracking, counts }) =>
      send(handover(order, chosenOf(lines, counts), tracking.trim() || null, once)),
  });
  const around = useScanOnButton((element) => element.querySelector("input")?.focus());
  const { counts } = form.values;
  const items = chosenOf(lines, counts);
  return (
    <NextStep title={usePackTitle(order, counts)}>
      <div ref={around} className="text-foreground mt-3 grid gap-4">
        {missing > 0 && <Notice tone="waiting">{text.missingWhy(missing)}</Notice>}
        <StepForm
          form={form}
          submit={pack.handover}
          // A scanner ends with Enter, which only leads to the button. The next scan replaces this one.
          needsPerson={{ kind: "send", consequence: pack.notify }}
          takesFocus
        >
          {/* First, because the number is on the parcel once it is packed. The scanner's field has the focus. */}
          <Tracking
            isScanned
            {...form.field("tracking")}
            onChange={(typed) => {
              form.change("tracking", typed);
              onType(typed.trim() !== "");
            }}
          />
          <Pieces
            order={order}
            counts={counts}
            onChange={(changed) => {
              form.change("counts", changed);
              onChoose(changed);
            }}
            error={form.field("counts").error}
            otherWay={otherWay}
          />
          {order.payBy === "cash" && order.due?.$money && items.length > 0 && (
            <AtDoor order={order} items={items} />
          )}
        </StepForm>
      </div>
    </NextStep>
  );
}

/** What this parcel has to bring, as its slip says it, so that nobody sends one with an old slip. */
function AtDoor({ order: { id }, items }: { order: Order; items: Items }) {
  const text = useWords(words);
  const query = useQuery({
    ...ask("orders.slips", { orders: [id], only: { items }, preview: true }),
  });
  return (
    <Loaded from={query}>
      {([slip]) => slip?.collect && <p>{text.toCollect(slip.collect)}</p>}
    </Loaded>
  );
}
