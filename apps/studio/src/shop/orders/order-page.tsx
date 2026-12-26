import { StaffRefusal } from "@repo/staff-client";
import { Loaded, Notice, useFormat, type Action, type LinkAction } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Navigate } from "@tanstack/react-router";
import clsx from "clsx";
import {
  MapPin,
  PackageMinus,
  PackageOpen,
  Printer,
  RotateCcw,
  Undo2,
  XCircle,
} from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../../activity/use-history.tsx";
import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { wayOf } from "../../lists/way.ts";
import { Refund } from "../../money/refund.tsx";
import { NewestNote } from "../../notes/notes.tsx";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import type { Order } from "../data.ts";
import { Beside } from "./beside.tsx";
import { Cancel } from "./cancel.tsx";
import { ChangeBuyer } from "./change-buyer.tsx";
import { Happened } from "./happened.tsx";
import { Items } from "./items.tsx";
import { JustDoneNotice } from "./just-done.tsx";
import { First } from "./next-step.tsx";
import { OrderMark } from "./order-mark.tsx";
import { Return } from "./return.tsx";
import { useSlips } from "./slips.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { isStillHere, nameOf, useQueue } from "./use-queue.ts";
import { words } from "./words.ts";

/** The email about the last step goes out half a minute later. */
const isBeingTold = ({ sentAt, readyAt, toldAt }: Order) => {
  const stepAt = sentAt ?? readyAt;
  return stepAt !== null && Date.now() - stepAt < 60_000 && (toldAt === null || toldAt < stepAt);
};

/** Leads back to the list as somebody left it. */
function useBack() {
  const { orders } = usePageNames();
  return {
    label: orders,
    link: <Link to="/orders" search={wayOf("orders.list")?.address ?? {}} />,
  };
}

export function OrderPage() {
  const { order: name } = getRouteApi("/studio/orders/$order").useParams();
  const { orders } = usePageNames();
  const back = useBack();
  const query = useQuery({
    ...ask("orders.get", { order: name }),
    // Whoever packs it has it open for minutes, while a colleague may change the address or cancel it.
    refetchInterval: ({ state: { data } }) =>
      data && (isStillHere(data) || isBeingTold(data)) ? 10_000 : false,
  });
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  const order = query.data;
  if (!order)
    return (
      <Page title={orders} back={back}>
        <Loaded from={query}>{() => null}</Loaded>
      </Page>
    );
  // The rest of Studio only knows its ID, and people say its number.
  if (nameOf(order) !== name)
    return <Navigate to="/orders/$order" params={{ order: nameOf(order) }} replace />;
  return <OneOrder key={order.id} order={order} />;
}

type Dialog = "refund" | "return" | "cancel" | "buyer";

function OneOrder({ order }: { order: Order }) {
  const text = useWords(words);
  const { moment } = useFormat();
  const can = useCan();
  const back = useBack();
  const queue = useQueue(order);
  const slips = useSlips();
  const call = useOrderCall();
  const [open, setOpen] = useState<Dialog>();
  const close = () => setOpen(undefined);
  const { id, number, status, buyer, address, at, sentAt, paidAt, canComeBack } = order;
  const payment = useQuery({
    ...ask("money.payment", { id: order.payment ?? "" }),
    enabled: order.payment !== null && can("payments.read"),
  }).data;
  const history = useHistoryOf({
    kind: "order",
    collection: null,
    id,
    name: number === null ? text.withoutNumber : text.order(number),
  });

  const here = isStillHere(order);
  const isPlaced = status !== "started" && status !== "cancelled";
  const canRefund = can("payments.refund") && payment !== undefined;
  const beside = (name: string | undefined, label: string): LinkAction | undefined =>
    name === undefined
      ? undefined
      : { label, link: <Link to="/orders/$order" params={{ order: name }} /> };
  const stepsBack = status === "ready" || status === "sent" || status === "collected";
  const when = (isThere: boolean, action: Action) => (isThere ? [action] : []);

  return (
    <Page
      title={number === null ? text.withoutNumber : text.order(number)}
      back={back}
      state={<OrderMark order={order} />}
      facts={text.placed(moment(at), buyer.name || buyer.email)}
      beside={{
        previous: beside(queue.previous, text.before),
        next: beside(queue.next, text.after),
      }}
      actions={[
        ...when(paidAt !== null && can("orders.fulfil"), {
          label: text.printSlip,
          icon: <Printer aria-hidden />,
          onAction: () => slips.print([id]),
        }),
        ...when(canRefund && paidAt !== null && payment.left.$money[0] > 0, {
          label: text.refund,
          icon: <Undo2 aria-hidden />,
          onAction: () => setOpen("refund"),
        }),
      ]}
      more={[
        [
          ...when(here && can("orders.edit"), {
            label: address ? text.changeAddress : text.changeBuyer,
            icon: <MapPin aria-hidden />,
            onAction: () => setOpen("buyer"),
          }),
          ...when(canComeBack !== "none" && can("orders.edit"), {
            label: sentAt === null ? text.leaveOut : text.return,
            icon: sentAt === null ? <PackageMinus aria-hidden /> : <PackageOpen aria-hidden />,
            onAction: () => setOpen("return"),
          }),
          ...when(stepsBack && can("orders.fulfil"), {
            label: stepsBack ? text.not[status] : "",
            icon: <RotateCcw aria-hidden />,
            onAction: async () => {
              if (stepsBack) await call("orders.step_back", { id, from: status });
            },
          }),
        ],
        when(isPlaced && can("payments.refund"), {
          label: text.cancel,
          icon: <XCircle aria-hidden />,
          onAction: () => setOpen("cancel"),
        }),
        history,
      ]}
      aside={<Beside order={order} payment={payment} />}
    >
      {order.refundProblems.map((problem) => (
        <Notice key={problem} tone="bad">
          {problem}
        </Notice>
      ))}
      <div className="empty:hidden">
        <NewestNote about={{ kind: "order", collection: null, id }} />
      </div>
      <div className={clsx("empty:hidden", here && "max-md:order-2")}>
        <First order={order} findNext={queue.findNext} payment={payment} />
      </div>
      <JustDoneNotice />
      {/* On a phone, whoever packs takes the things from the shelf first, and then has a number to scan. */}
      <div className={clsx(here && "max-md:order-1")}>
        <Items order={order} />
      </div>
      <div className={clsx("empty:hidden", here && "max-md:order-3")}>
        <Happened order={order} />
      </div>
      {slips.printout}
      <ChangeBuyer
        order={order}
        isOpen={open === "buyer"}
        onOpenChange={(isOpen) => setOpen(isOpen ? "buyer" : undefined)}
      />
      {open === "return" && <Return order={order} onClose={close} />}
      {open === "cancel" && <Cancel order={order} onClose={close} />}
      {open === "refund" && payment && <Refund payment={payment} begins="keep" onClose={close} />}
    </Page>
  );
}
