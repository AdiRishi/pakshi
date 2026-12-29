import { dayOf } from "@repo/definition/values";
import { Button, NextStep, Section, toast, useFormat, useUi } from "@repo/ui";
import { Copy, HandHelping, PackageCheck } from "lucide-react";
import { useState } from "react";

import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import type { Payment } from "../../money/data.ts";
import { MayBePaid } from "../../money/may-be-paid.tsx";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { SendStep } from "../couriers/send-step.tsx";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { packingWords } from "./packing-words.ts";
import { whenTold } from "./parcel-list.tsx";
import { packable } from "./pieces.tsx";
import { progressWords } from "./progress-words.ts";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { type StepProps, useGoOn } from "./use-send.ts";
import { words } from "./words.ts";

interface FirstProps extends StepProps {
  /** `undefined` for somebody who may not see it, and until it is known. */
  payment: Payment | undefined;
}

/** What an order waits for. One that is sent waits for nothing, and its parcels stand first. */
export function First({ payment, ...props }: FirstProps) {
  const { order } = props;
  const canSend = useCan()("orders.fulfil");
  const blocked = order.missing + order.waiting > 0;
  switch (order.status) {
    case "part_sent":
      return canSend && order.lines.some((line) => packable(line) > 0) && <Remaining {...props} />;
    case "to_send":
      return canSend && order.lines.some((line) => packable(line) > 0) && <SendStep {...props} />;
    case "to_collect":
      return canSend && !blocked && <GetReady {...props} />;
    case "ready":
      return canSend && !blocked && <HandOver order={order} />;
    case "started":
    case "unpaid":
      return <Unpaid order={order} payment={payment} />;
    case "not_delivered":
    case "sent":
    case "collected":
    case "cancelled":
      return null;
  }
}

function Remaining(props: StepProps) {
  const { order } = props;
  const text = useWords(packingWords);
  const describe = useThings();
  const [packing, setPacking] = useState(false);
  if (packing || order.label || order.missing || order.waiting) return <SendStep {...props} />;
  return (
    <Section title={text.here}>
      <p className="font-semibold wrap-anywhere">{describe(order.things)}</p>
      <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <span className="text-muted-foreground">{order.delivery}</span>
        <Button
          label={text.pack}
          variant="solid"
          icon={<PackageCheck aria-hidden />}
          onAction={() => setPacking(true)}
        />
      </div>
    </Section>
  );
}

function useCollected(order: Order) {
  const text = useWords(words);
  const call = useOrderCall();
  const pack = useWords(packingWords);
  return {
    asks: {
      kind: "send",
      question: pack.pickup,
      consequence: pack.pickedUp,
      confirm: text.collected,
    } as const,
    onAction: async () => {
      await call("orders.collected", { id: order.id });
      toast.success(text.isCollected(nameOf(order)));
    },
  };
}

function GetReady(props: StepProps) {
  const { order } = props;
  const text = useWords(words);
  const call = useOrderCall();
  const goOn = useGoOn(props);
  const collected = useCollected(order);
  const { id, buyer } = order;
  return (
    <NextStep
      title={text.getReady}
      action={{
        label: text.ready,
        icon: <PackageCheck aria-hidden />,
        onAction: async () => {
          const at = Date.now();
          const { parcel } = await call("orders.ready", { id, canTakeBack: true });
          await goOn({ parcel, at, step: "ready" });
        },
      }}
    >
      <p>{text.readyWhy(buyer.name)}</p>
      <div className="-ms-3 mt-1">
        <Button label={text.alreadyCollected} variant="quiet" {...collected} />
      </div>
    </NextStep>
  );
}

function HandOver({ order }: { order: Order }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const collected = useCollected(order);
  const { buyer, parcels } = order;
  const parcel = parcels.find(({ state }) => state === "packed");
  const told = parcel ? whenTold(parcel, parcel.packedAt) : null;
  return (
    <NextStep
      title={text.waitsForBuyer(buyer.name)}
      action={{
        label: text.collected,
        icon: <HandHelping aria-hidden />,
        ...collected,
      }}
    >
      {told === null ? text.notTold : text.toldReady(momentInside(told))}
    </NextStep>
  );
}

function Unpaid({ order, payment }: Pick<FirstProps, "order" | "payment">) {
  const text = useWords(words);
  const { texts, timeZone } = useUi();
  const progress = useWords(progressWords);
  const { day } = useFormat();
  const now = useNow();
  const money = useMoney();
  const { buyer, status, payUntil, funding } = order;
  const name = buyer.name || buyer.email;
  const link = payment?.link;
  if (!funding) return <NextStep title={progress.hold}>{progress.pause}</NextStep>;
  if (funding.held) return <NextStep title={progress.held}>{progress.heldWhy}</NextStep>;
  const checking = funding.payments.find((one) => one.state === "checking");
  if (checking) return <MayBePaid payment={checking.id} />;
  if (payment?.mayBePaid) return <MayBePaid payment={payment.id} />;
  if (status === "started") return <NextStep title={text.left(name)}>{text.leftWhy}</NextStep>;
  if (
    funding.due.$money[0] > 0 &&
    funding.payments.some((one) => one.purpose === "balance" && one.state === "open")
  ) {
    return (
      <NextStep title={text.balanceDue(money(funding.due))}>
        {funding.declined ? text.balanceDeclined : text.balanceSent}
      </NextStep>
    );
  }
  if (payUntil === null)
    return <NextStep title={text.waitsForPayment}>{text.waitsForPaymentWhy}</NextStep>;
  const isOver = payUntil <= now;
  return (
    <NextStep
      // It ends with the day before midnight.
      title={isOver ? text.payByPacked : text.payBy(day(dayOf(payUntil - 1, timeZone)))}
      action={
        link
          ? {
              label: text.copyLink,
              icon: <Copy aria-hidden />,
              onAction: async () => {
                await navigator.clipboard.writeText(link);
                toast.success(texts.copied);
              },
            }
          : undefined
      }
    >
      {isOver ? text.payByPackedWhy : text.payByWhy}
    </NextStep>
  );
}
