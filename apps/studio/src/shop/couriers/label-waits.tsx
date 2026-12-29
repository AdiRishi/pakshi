import { nameOfThing } from "@repo/definition/values";
import { Button, NextStep, StepForm, useForm } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { packingWords } from "../orders/packing-words.ts";
import { nameOf } from "../orders/use-queue.ts";
import { handover, type StepProps, useSend } from "../orders/use-send.ts";
import { type Booking, usePacking, waitingOf } from "./data.ts";
import { usePrintLabel } from "./print-label.ts";
import { useCancelLabel } from "./use-cancel-label.ts";
import { words } from "./words.ts";

/** Gives a function that says what was booked, such as "Royal Mail Tracked 48 with Shippo, £4.20." */
export function useBookedText() {
  const text = useWords(words);
  const money = useMoney();
  return ({ service, courier, price }: Booking) => text.booked(service, courier, money(price));
}

/** A label is there, and its parcel hasn't left: somebody took it back, or the answer came late. */
export function LabelWaits({ booking, ...props }: StepProps & { booking: Booking }) {
  const { order } = props;
  const text = useWords(words);
  const pack = useWords(packingWords);
  const describe = useBookedText();
  const printLabel = usePrintLabel();
  const cancelLabel = useCancelLabel(order);
  const send = useSend(props);
  const { id, courier, tracking, trackingUrl, isForOldAddress, canCancel } = booking;
  const { items } = booking;
  const consequence = pack.notify;
  const form = useForm({
    saved: {},
    save: () => send(handover(order, items, tracking ?? trackingUrl, id), id),
  });
  if (isForOldAddress)
    return (
      <NextStep title={text.oldAddress} action={canCancel ? cancelLabel(booking) : undefined}>
        {text.oldAddressWhy} {!canCancel && text.cancelThere(courier)}
      </NextStep>
    );
  return (
    <NextStep title={pack.label}>
      <p>
        {describe(booking)} {tracking ?? trackingUrl}
      </p>
      <ul className="mt-2">
        {items.map(({ line, quantity }) => {
          const piece = order.lines.find(({ id }) => id === line);
          return (
            piece && (
              <li key={line}>
                {quantity} × {nameOfThing(piece)}
              </li>
            )
          );
        })}
      </ul>
      <p className="mt-2">{pack.print}</p>
      <div className="text-foreground -ms-3 mt-1 mb-3 flex flex-wrap">
        <Button {...printLabel.first(id, nameOf(order))} variant="quiet" />
        {canCancel && <Button {...cancelLabel(booking)} variant="quiet" />}
      </div>
      <StepForm form={form} submit={pack.handover} needsPerson={{ kind: "send", consequence }}>
        {null}
      </StepForm>
    </NextStep>
  );
}

/** A label that nobody will use, because the order was cancelled or has left in another way. */
export function SpareLabel({ order }: { order: Order }) {
  const text = useWords(words);
  const describe = useBookedText();
  const cancelLabel = useCancelLabel(order);
  const canSend = useCan()("orders.fulfil");
  const packing = usePacking(order, canSend);
  const booking = packing && waitingOf(packing);
  const isNeeded = order.status === "to_send" || order.status === "part_sent";
  if (isNeeded || booking?.state !== "booked") return null;
  const { courier, canCancel } = booking;
  return (
    <NextStep title={text.spare} action={canCancel ? cancelLabel(booking) : undefined}>
      {canCancel
        ? text.spareWhy(describe(booking))
        : `${describe(booking)} ${text.cancelThere(courier)}`}
    </NextStep>
  );
}
