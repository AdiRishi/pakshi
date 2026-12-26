import { dayOf } from "@repo/definition/values";
import { StaffRefusal } from "@repo/staff-client";
import { Button, NextStep, Notice, StepForm, toast, useForm, useFormat, useUi } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Copy, HandHelping, PackageCheck } from "lucide-react";
import { useState } from "react";

import { ask } from "../../api.ts";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { wayOf } from "../../lists/way.ts";
import type { Payment } from "../../money/data.ts";
import { atFields } from "../../saving/refused.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { chosenOf, Counts, type Items } from "./counts.tsx";
import { whenTold } from "./parcel-list.tsx";
import { Tracking } from "./tracking.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { useScanOnButton } from "./use-scan-on-button.ts";
import { words } from "./words.ts";

interface StepProps {
  order: Order;
  /** Hears what somebody has chosen for the next parcel, for its slip. */
  onChoose: (items: Items) => void;
  /** Hears whether the field has something that nobody has saved. */
  onType: (isTyping: boolean) => void;
  /** Gives the order that waits next, to go on with. */
  findNext: () => Promise<string | undefined>;
}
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
    case "to_send":
    case "part_sent":
      return canSend && order.lines.some((line) => packable(line) > 0) && <Send {...props} />;
    case "to_collect":
      return canSend && !blocked && <GetReady {...props} />;
    case "ready":
      return canSend && !blocked && <HandOver order={order} />;
    case "started":
    case "unpaid":
      return <Unpaid order={order} payment={payment} />;
    case "sent":
    case "collected":
    case "cancelled":
      return null;
  }
}

/** Goes on with the next order that waits. That page says what was done to this one, with a way back. */
function useGoOn({ order: { id, number }, findNext }: StepProps) {
  const navigate = useNavigate();
  return async (step: "sent" | "ready", { parcel, at }: { parcel: string; at: number }) => {
    const orders = [{ id, parcel, name: number ?? id }];
    const state = { justDone: { orders, step, at } };
    const next = await findNext();
    await navigate(
      next === undefined
        ? { to: "/orders", search: wayOf("orders.list")?.address ?? { list: "to_send" }, state }
        : { to: "/orders/$order", params: { order: next }, state },
    );
  };
}

const packable = (line: Order["lines"][number]) => line.toSend - line.missing - line.waiting;

function Send(props: StepProps) {
  const { order, onChoose, onType } = props;
  const text = useWords(words);
  const call = useOrderCall();
  const goOn = useGoOn(props);
  const { id, buyer, missing, parcels } = order;
  const lines = order.lines.filter(({ toSend }) => toSend > 0);
  // Staff took this one back, and it kept what they had typed.
  const before = parcels.find(({ state }) => state === "packed");
  // Whoever packs sends what is there, unless they choose something else.
  const [isPart, setIsPart] = useState(missing + order.waiting > 0);
  // It names this parcel, so that nothing goes twice if the first answer gets lost.
  const [once, setOnce] = useState(() => crypto.randomUUID());
  const form = useForm({
    saved: {
      tracking: before?.tracking ?? before?.trackingUrl ?? "",
      counts: Object.fromEntries(lines.map((line): [string, number] => [line.id, packable(line)])),
    },
    check: ({ counts }) => ({ counts: chosenOf(lines, counts).length ? undefined : text.nothing }),
    save: ({ tracking, counts }) =>
      atFields(async () => {
        const typed = tracking.trim();
        const at = Date.now();
        try {
          const { parcel } = await call("orders.send", {
            id,
            // Whoever sends some of the same thing at this moment has changed what is left of it.
            items: chosenOf(lines, counts).map((item) => ({
              ...item,
              of: lines.find(({ id: line }) => line === item.line)?.toSend ?? 0,
            })),
            once,
            tracking: typed || null,
            canTakeBack: true,
          });
          // The order can stay open, and what goes next is another parcel.
          setOnce(crypto.randomUUID());
          await goOn("sent", { parcel, at });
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
  const items = chosenOf(lines, counts).reduce((sum, { quantity }) => sum + quantity, 0);
  const all = lines.reduce((sum, { toSend }) => sum + toSend, 0);
  return (
    <NextStep title={text.sendTitle(items, order.status === "part_sent" && items === all)}>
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
          {isPart ? (
            <Counts
              lines={lines}
              mostOf={packable}
              counts={counts}
              onChange={(changed) => {
                form.change("counts", changed);
                onChoose(chosenOf(lines, changed));
              }}
              error={form.field("counts").error}
            />
          ) : (
            all > 1 && (
              <div className="-ms-3">
                <Button label={text.sendPart} variant="quiet" onAction={() => setIsPart(true)} />
              </div>
            )
          )}
          {order.payBy === "cash" && order.due && (
            <AtDoor order={order} items={chosenOf(lines, counts)} />
          )}
          {items < all && items > 0 && <p>{text.restWaits(all - items)}</p>}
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

function useCollected(order: Order) {
  const text = useWords(words);
  const call = useOrderCall();
  return async () => {
    await call("orders.collected", { id: order.id });
    toast.success(text.isCollected(nameOf(order)));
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
          await goOn("ready", { parcel, at });
        },
      }}
    >
      <p>{text.readyWhy(buyer.name)}</p>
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
  const { buyer, parcels } = order;
  const parcel = parcels.find(({ state }) => state === "packed");
  const told = parcel ? whenTold(parcel, parcel.packedAt) : null;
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
