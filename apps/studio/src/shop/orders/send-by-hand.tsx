import { StaffRefusal } from "@repo/staff-client";
import { NextStep, Notice, StepForm, toast, useForm } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import type { Order } from "../data.ts";
import { chosenOf, type Items } from "./counts.tsx";
import { Pieces, piecesOf, usePackTitle } from "./pieces.tsx";
import { Tracking } from "./tracking.tsx";
import { nameOf } from "./use-queue.ts";
import { useScanOnButton } from "./use-scan-on-button.ts";
import { type StepProps, useSend } from "./use-send.ts";
import { words } from "./words.ts";

interface SendByHandProps extends StepProps {
  otherWay?: ReactNode;
}

/** For whoever has the number of the parcel from somewhere else. */
export function SendByHand({ otherWay, ...props }: SendByHandProps) {
  const { order, onChoose, onType } = props;
  const text = useWords(words);
  const send = useSend(props);
  const { buyer, missing, parcels } = order;
  const { lines, counts: whole } = piecesOf(order);
  // Staff took this one back, and it kept what they had typed.
  const before = parcels.find(({ state }) => state === "packed");
  const [once, setOnce] = useState(() => crypto.randomUUID());
  const form = useForm({
    saved: { tracking: before?.tracking ?? before?.trackingUrl ?? "", counts: whole },
    check: ({ counts }) => ({ counts: chosenOf(lines, counts).length ? undefined : text.nothing }),
    save: ({ tracking, counts }) =>
      atFields(async () => {
        const typed = tracking.trim();
        try {
          await send({ items: chosenOf(lines, counts), once, tracking: typed || null }, () => {
            // The order can stay open, and what goes next is another parcel.
            setOnce(crypto.randomUUID());
            return {};
          });
        } catch (error) {
          // The page shows what a colleague did, and this form is gone with what was typed.
          if (error instanceof StaffRefusal && error.code === "condition")
            toast.error(text.wasFaster(nameOf(order), typed));
          throw error;
        }
      }),
  });
  const around = useScanOnButton((element) => element.querySelector("input")?.focus());
  const { counts } = form.values;
  return (
    <NextStep title={usePackTitle(order, counts)}>
      <div ref={around} className="text-foreground mt-3 grid gap-4">
        {missing > 0 && <Notice tone="waiting">{text.missingWhy(missing)}</Notice>}
        <StepForm
          form={form}
          submit={text.send}
          // A scanner ends with Enter, which only leads to the button. The next scan replaces this one.
          needsPerson={{ kind: "send", consequence: text.sendWhy(buyer.name) }}
          takesFocus
        >
          {/* First, because the number is on the parcel once it is packed. The scanner's field has the focus. */}
          <Tracking
            buyer={buyer.name}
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
              onChoose(chosenOf(lines, changed));
            }}
            error={form.field("counts").error}
            otherWay={otherWay}
          />
          {order.payBy === "cash" && order.due && (
            <AtDoor order={order} items={chosenOf(lines, counts)} />
          )}
        </StepForm>
      </div>
    </NextStep>
  );
}

/** What this parcel has to bring, as its slip says it, so that nobody sends one with an old slip. */
function AtDoor({ order: { id }, items }: { order: Order; items: Items }) {
  const text = useWords(words);
  const { data } = useQuery({
    ...ask("orders.slips", { orders: [id], only: { items } }),
    enabled: items.length > 0,
    placeholderData: keepPreviousData,
  });
  const collect = data?.[0]?.collect;
  return collect && <p>{text.toCollect(collect)}</p>;
}
