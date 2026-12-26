import { dayOf } from "@repo/definition/values";
import {
  Button,
  CopyButton,
  NextStep,
  Notice,
  Section,
  StepForm,
  TextField,
  TextLink,
  toast,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { useNavigate } from "@tanstack/react-router";
import { Copy, HandHelping, PackageCheck } from "lucide-react";
import { useState } from "react";

import { Anchor } from "../../components/anchor.tsx";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { wayOf } from "../../lists/way.ts";
import type { Payment } from "../../money/data.ts";
import { atFields } from "../../saving/refused.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { CorrectTracking } from "./correct-tracking.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

interface StepProps {
  order: Order;
  /** The order that waits next, to go on with. */
  next: string | undefined;
}
interface FirstProps extends StepProps {
  /** `undefined` for somebody who may not see it, and until it is known. */
  payment: Payment | undefined;
}

/** What an order waits for, or else where it is. It is what most people open the page for. */
export function First({ payment, ...props }: FirstProps) {
  const { order } = props;
  const canSend = useCan()("orders.fulfil");
  switch (order.status) {
    case "to_send":
      return canSend && <Send {...props} />;
    case "to_collect":
      return canSend && <GetReady {...props} />;
    case "ready":
      return canSend && <HandOver order={order} />;
    case "started":
    case "unpaid":
      return <Unpaid order={order} payment={payment} />;
    case "sent":
    case "collected":
      return <WhereItIs order={order} />;
    case "cancelled":
      return null;
  }
}

/** Goes on with the next order that waits. That page says what was done to this one, with a way back. */
function useGoOn({ order: { id, number }, next }: StepProps) {
  const navigate = useNavigate();
  return async (step: "sent" | "ready") => {
    const state = { justDone: { orders: [{ id, name: number ?? id }], step, at: Date.now() } };
    await navigate(
      next === undefined
        ? { to: "/orders", search: wayOf("orders.list")?.address ?? { list: "to_send" }, state }
        : { to: "/orders/$order", params: { order: next }, state },
    );
  };
}

function Send({ order, next }: StepProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const goOn = useGoOn({ order, next });
  const { id, buyer, lines, missing } = order;
  const form = useForm({
    saved: { tracking: order.tracking ?? order.trackingUrl ?? "" },
    save: ({ tracking }) =>
      atFields(async () => {
        await call("orders.send", { id, tracking: tracking.trim() || null, canTakeBack: true });
        await goOn("sent");
      }),
  });
  const items = lines.reduce((sum, { left }) => sum + left, 0);
  return (
    <NextStep title={text.sendTitle(items)}>
      <div className="text-foreground mt-3 grid gap-4">
        {missing > 0 && <Notice tone="waiting">{text.missingWhy(missing)}</Notice>}
        <StepForm
          form={form}
          submit={text.send}
          // A scanner ends with Enter, which only leads to the button.
          needsPerson={{ kind: "send", consequence: text.sendWhy(buyer.name) }}
          takesFocus
        >
          <TextField
            label={text.tracking}
            hint={`${text.trackingHint} ${text.sendWhy(buyer.name)}`}
            isScanned
            {...form.field("tracking")}
          />
        </StepForm>
      </div>
    </NextStep>
  );
}

function useCollected(order: Order) {
  const text = useWords(words);
  const call = useOrderCall();
  return async () => {
    await call("orders.collected", { id: order.id });
    toast.success(text.isCollected(nameOf(order)));
  };
}

function GetReady({ order, next }: StepProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const goOn = useGoOn({ order, next });
  const collected = useCollected(order);
  const { id, buyer, missing } = order;
  return (
    <NextStep
      title={text.getReady}
      action={{
        label: text.ready,
        icon: <PackageCheck aria-hidden />,
        onAction: async () => {
          await call("orders.ready", { id, canTakeBack: true });
          await goOn("ready");
        },
      }}
    >
      <p>{text.readyWhy(buyer.name)}</p>
      {missing > 0 && <p className="mt-2">{text.missingWhy(missing)}</p>}
      <div className="-ms-3 mt-1">
        <Button label={text.alreadyCollected} variant="quiet" onAction={collected} />
      </div>
    </NextStep>
  );
}

function HandOver({ order }: { order: Order }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const collected = useCollected(order);
  const { buyer, readyAt } = order;
  const told = whenTold(order, readyAt);
  return (
    <NextStep
      title={text.waitsForBuyer(buyer.name)}
      action={{
        label: text.collected,
        icon: <HandHelping aria-hidden />,
        onAction: collected,
      }}
    >
      {told === null ? text.notTold : text.toldReady(momentInside(told))}
    </NextStep>
  );
}

/** When the buyer got the email about the last step. One about a step before doesn't count. */
const whenTold = ({ toldAt }: Order, stepAt: number | null) =>
  toldAt !== null && stepAt !== null && toldAt >= stepAt ? toldAt : null;

function Unpaid({ order, payment }: Pick<FirstProps, "order" | "payment">) {
  const text = useWords(words);
  const { texts, timeZone } = useUi();
  const { day } = useFormat();
  const now = useNow();
  const { buyer, status, payUntil } = order;
  const name = buyer.name || buyer.email;
  const link = payment?.link;
  if (status === "started") return <NextStep title={text.left(name)}>{text.leftWhy}</NextStep>;
  if (payUntil === null)
    return <NextStep title={text.waitsForBank}>{text.waitsForBankWhy(name)}</NextStep>;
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

const aMinute = 60_000;

/** The answer for a buyer who calls. */
function WhereItIs({ order }: { order: Order }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const now = useNow();
  const canSend = useCan()("orders.fulfil");
  const [isCorrecting, setIsCorrecting] = useState(false);
  const { status, sentAt, tracking, trackingUrl } = order;
  if (sentAt === null) return null;
  const when = momentInside(sentAt);
  if (status === "collected")
    return <Section title={text.whereIsIt}>{text.collectedAt(when)}</Section>;
  const isTold = whenTold(order, sentAt) !== null;
  return (
    <Section
      title={text.whereIsIt}
      action={
        canSend
          ? {
              label: tracking || trackingUrl ? text.correct : text.add,
              about: text.tracking,
              onAction: () => setIsCorrecting(true),
            }
          : undefined
      }
    >
      <p>
        {text.sentAt(when)}.{" "}
        {isTold ? text.told : now - sentAt < aMinute ? text.isTold : text.wasNotTold}
      </p>
      {tracking && (
        <p className="flex items-center gap-1">
          <span className="text-muted-foreground">{text.tracking}:</span>
          <span className="select-all">{tracking}</span>
          <CopyButton text={tracking} label={text.copyTracking} />
        </p>
      )}
      {trackingUrl && (
        <p>
          <TextLink link={<Anchor href={trackingUrl} target="_blank" />}>{text.follow}</TextLink>
        </p>
      )}
      {!tracking && !trackingUrl && <p className="text-muted-foreground">{text.noTracking}</p>}
      <CorrectTracking order={order} isOpen={isCorrecting} onOpenChange={setIsCorrecting} />
    </Section>
  );
}
