import { Mark, useFormat, type Tone } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { words as moneyWords } from "../../money/words.ts";
import { useCan } from "../../shell/me.ts";
import type { ListedOrder, OrderStatus } from "../data.ts";
import { packingWords } from "./packing-words.ts";
import { progressWords } from "./progress-words.ts";
import { words as refundWords } from "./returns/words.ts";
import { words } from "./words.ts";

const tones: Record<OrderStatus, Tone> = {
  started: "neutral",
  unpaid: "neutral",
  to_send: "waiting",
  to_collect: "waiting",
  ready: "neutral",
  part_sent: "waiting",
  sent: "good",
  not_delivered: "bad",
  delivered: "good",
  collected: "good",
  cancelled: "neutral",
};

/** Where an order stands, and whether something in it is missing. */
export function OrderMark({
  order: { status, missing, comesOn, fulfilment },
}: {
  order: Pick<ListedOrder, "status" | "missing" | "comesOn" | "fulfilment">;
}) {
  const { day } = useFormat();
  const text = useWords(words);
  const progress = useWords(progressWords);
  const paused = status === "unpaid" || status === "started";
  return (
    <span className="inline-flex flex-wrap gap-x-3">
      {paused && fulfilment === "part_sent" && <Mark tone="waiting">{text.status.part_sent}</Mark>}
      <Mark tone={tones[status]}>{paused ? progress.hold : text.status[status]}</Mark>
      {comesOn && <Mark tone="waiting">{text.waitsUntil(day(comesOn))}</Mark>}
      {missing > 0 && <Mark tone="bad">{text.missing(missing)}</Mark>}
    </span>
  );
}

export function OrderPaymentMark({ order }: { order: ListedOrder }) {
  const text = useWords(progressWords);
  const labels = useWords(words);
  const refunds = useWords(refundWords);
  const payments = useWords(moneyWords);
  const { funding, isDueAtDoor, status, total } = order;
  if (!funding) return null;
  const paid = funding.paid.$money[0];
  const back = funding.refunded.$money[0];
  const waiting = funding.goingBack.$money[0];
  const dispute = funding.disputed.$money[0];
  const due = funding.due.$money[0];
  const standing = () => {
    if (funding.checking.$money[0]) return <Mark tone="waiting">{text.checking}</Mark>;
    if (isDueAtDoor) return <Mark>{labels.cash}</Mark>;
    if (due && !funding.held) {
      if (funding.declined) return <Mark tone="bad">{text.declined}</Mark>;
      if (paid && funding.deposit) return <Mark tone="waiting">{refunds.purpose.deposit}</Mark>;
      return <Mark tone="waiting">{paid ? text.partPaid : labels.status.unpaid}</Mark>;
    }
    if (waiting || dispute) return null;
    if (back) return <Mark>{back < paid ? text.partial : labels.refunded}</Mark>;
    if (total.$money?.[0] === 0 && !paid) return <Mark>{labels.free}</Mark>;
    return paid ? (
      <Mark tone="good">{text.paid}</Mark>
    ) : (
      <Mark>{status === "cancelled" ? labels.status.cancelled : labels.status.unpaid}</Mark>
    );
  };
  return (
    <span className="inline-flex flex-wrap gap-x-3">
      {standing()}
      {funding.isTest && <Mark tone="waiting">{payments.test}</Mark>}
      {waiting > 0 && <Mark tone="waiting">{text.pending}</Mark>}
      {dispute > 0 && <Mark tone="bad">{text.disputed}</Mark>}
    </span>
  );
}

export function QueueStep({ order, draft }: { order: ListedOrder; draft: boolean }) {
  const text = useWords(progressWords);
  const pack = useWords(packingWords);
  const labels = useWords(words);
  const money = useMoney();
  const fulfil = useCan()("orders.fulfil");
  const { status, funding } = order;
  if (draft) return text.editDraft;
  if (funding?.held || funding?.checking.$money[0]) return text.checkPayment;
  if (funding?.goingBack.$money[0]) return text.checkRefund;
  if (order.review === "return") return text.reviewReturn;
  if (order.review === "parcel" || status === "not_delivered") return text.reviewParcel;
  if (status === "unpaid" || status === "started")
    return funding?.due.$money[0] ? labels.balanceDue(money(funding.due)) : text.wait;
  if (status === "sent") return funding?.refunded.$money[0] ? text.history : text.track;
  if (status === "delivered" || status === "collected" || status === "cancelled")
    return text.history;
  if (!fulfil) return text.review;
  const count = order.things.reduce((sum, line) => sum + line.quantity, 0);
  const missing = order.missing + order.waiting;
  if (missing && (missing >= count || status === "to_collect" || status === "ready"))
    return text.stock;
  if (status === "ready") return text.collect;
  if (status === "to_collect") return labels.getReady;
  if (order.label === "booked") return pack.handover;
  return status === "part_sent" && !missing ? pack.pack : text.pack;
}
