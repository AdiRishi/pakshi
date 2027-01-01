import { StaffRefusal } from "@repo/staff-client";
import { Loaded, Notice, toast, useFormat, type Action, type LinkAction } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Navigate } from "@tanstack/react-router";
import {
  Link2,
  MapPin,
  PackageMinus,
  Pencil,
  Printer,
  RotateCcw,
  Undo2,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as z from "zod/mini";

import { useHistoryOf } from "../../activity/use-history.tsx";
import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { NewestNote } from "../../notes/notes.tsx";
import { useCan } from "../../shell/me.ts";
import { useMayOpen, usePageNames } from "../../shell/menu.tsx";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { SpareLabel } from "../couriers/label-waits.tsx";
import { followsSales, type Order } from "../data.ts";
import { useOrdersBack } from "./back.tsx";
import { Beside, useBuyerAccess } from "./beside.tsx";
import { Cancel } from "./cancel.tsx";
import { ChangeBuyer } from "./change-buyer.tsx";
import { chosenOf, type Chosen } from "./counts.tsx";
import { editWords } from "./edit-words.ts";
import { Happened } from "./happened.tsx";
import { Items } from "./items.tsx";
import { JustDoneNotice } from "./just-done.tsx";
import { NewLink } from "./new-link.tsx";
import { First } from "./next-step.tsx";
import { OrderMark, OrderPaymentMark } from "./order-mark.tsx";
import { packingWords } from "./packing-words.ts";
import { ParcelList } from "./parcel-list.tsx";
import { Payments } from "./payments.tsx";
import { piecesOf } from "./pieces.tsx";
import { ProposalHistory } from "./proposals.tsx";
import { Return } from "./return.tsx";
import { Returns, Refunds, Claims } from "./returns/history.tsx";
import { awaitingCreditNumber, useOptions } from "./returns/options.ts";
import { Requests } from "./returns/requests.tsx";
import { words as returnWords } from "./returns/words.ts";
import { RevisionHistory } from "./revision-history.tsx";
import { revisionWords } from "./revision-words.ts";
import { useSlips } from "./slips.tsx";
import { Stranded } from "./stranded.tsx";
import { isOurs, useOrderCall } from "./use-order-call.ts";
import { isStillHere, nameOf, useQueue } from "./use-queue.ts";
import { words } from "./words.ts";

/** The email about the last step goes out half a minute later. */
const isBeingTold = ({ parcels }: Order) =>
  parcels.some(({ sentAt, packedAt, toldAt }) => {
    const stepAt = sentAt ?? packedAt;
    return stepAt !== null && Date.now() - stepAt < 60_000 && (toldAt === null || toldAt < stepAt);
  });

export function OrderPage() {
  const { order: name } = getRouteApi("/studio/orders/$order").useParams();
  const { orders } = usePageNames();
  const canOpenDraft = useMayOpen()("/orders/drafts/$id");
  const back = useOrdersBack();
  const query = useQuery({
    ...ask("orders.get", { order: name }),
    // Whoever packs it has it open for minutes, while a colleague may change the address or cancel it.
    refetchInterval: ({ state: { data } }) =>
      data &&
      (isStillHere(data) ||
        data.status === "unpaid" ||
        isBeingTold(data) ||
        (data.refunded && !data.isBack))
        ? 10_000
        : false,
  });
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") {
    if (canOpenDraft && z.uuid().safeParse(name).success)
      return <Navigate to="/orders/drafts/$id" params={{ id: name }} replace />;
    return <NotFound />;
  }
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

type Dialog = "leave out" | "cancel" | "buyer" | "new link";

function OneOrder({ order: saved }: { order: Order }) {
  const text = useWords(words);
  const can = useCan();
  const back = useOrdersBack();
  const pack = useWords(packingWords);
  const { contacts, erased } = useBuyerAccess(saved);
  const order =
    erased || !contacts
      ? { ...saved, buyer: { ...saved.buyer, name: erased ? text.erasedBuyer : pack.buyer } }
      : saved;
  const { moment, momentInside } = useFormat();
  const queue = useQueue(order);
  const slips = useSlips();
  const call = useOrderCall();
  const [open, setOpen] = useState<Dialog>();
  const [chosen, setChosen] = useState<{ revision: number; counts: Chosen }>();
  const pieces = piecesOf(order);
  const counts = chosen?.revision === order.revision ? chosen.counts : pieces.counts;
  const items = chosenOf(pieces.lines, counts);
  const close = () => setOpen(undefined);
  const { id, number, status, buyer, address, at, isReleased, canLeaveOut, parcels } = order;
  const payment = useQuery({
    ...ask("money.payment", { id: order.payment ?? "" }),
    enabled:
      order.payment !== null &&
      can("payments.read") &&
      (status === "started" || status === "unpaid"),
  }).data;
  const hasRefunds = order.refunded !== null && can("payments.read");
  const refunds = useQuery({
    ...ask("orders.refunds", { id }),
    enabled: hasRefunds,
    refetchInterval: ({ state }) =>
      state.data?.some(
        (one) => awaitingCreditNumber(one) || one.parts.some((part) => part.state === "pending"),
      )
        ? 10000
        : false,
  });
  const claims = useQuery({ ...ask("orders.claims", { id }), enabled: status !== "started" });
  const history = useHistoryOf({
    kind: "order",
    collection: null,
    id,
    name: number === null ? text.withoutNumber : text.order(number),
  });

  const here = isStillHere(order);
  const name = nameOf(order);
  const wasHere = useRef(here);
  const isTyping = useRef(false);
  useEffect(() => {
    // What somebody was typing is gone with the field.
    if (wasHere.current && !here && isTyping.current && !isOurs(id))
      toast.warning(text.isGoneMeanwhile(name));
    wasHere.current = here;
  }, [here, id, name, text]);
  const returns = useOptions(order);
  const afterSale = useWords(returnWords);
  const isPlaced = status !== "started" && status !== "cancelled";
  const blocked = order.funding?.held || Boolean(order.funding?.checking.$money[0]);
  const change = useWords(revisionWords);
  const mayRevise = useMayOpen()("/orders/$order/edit");
  const revisions = useQuery({
    ...ask("orders.revisions", { id }),
    enabled: mayRevise && status !== "started",
    ...followsSales,
  });
  const edits = useWords(editWords);
  const proposals = mayRevise ? (revisions.data?.proposals ?? []) : [];
  const pending = proposals.find((edit) => edit.status === "pending");
  const changes = mayRevise ? (revisions.data?.history ?? []) : [];
  const latest = Math.max(
    at,
    ...(order.funding?.payments ?? []).map((one) => one.paidAt ?? 0),
    ...(refunds.data ?? []).map((one) => one.at),
    ...changes.map((one) => one.at),
    ...proposals.map((edit) => edit.decidedAt ?? edit.at),
    ...order.returns.map((one) => one.at),
    order.cancelledAt ?? 0,
  );
  const beside = (name: string | undefined, label: string): LinkAction | undefined =>
    name === undefined
      ? undefined
      : { label, link: <Link to="/orders/$order" params={{ order: name }} /> };
  const collected = status === "ready" || status === "collected" ? { from: status } : undefined;
  const when = (isThere: boolean, action: Action) => (isThere ? [action] : []);

  return (
    <Page
      title={number === null ? text.withoutNumber : text.order(number)}
      back={back}
      state={
        <span className="inline-flex flex-wrap gap-x-3">
          <OrderPaymentMark order={order} />
          <OrderMark order={order} />
        </span>
      }
      facts={contacts ? text.placed(moment(at), buyer.name || buyer.email) : moment(at)}
      beside={{
        previous: beside(queue.previous, text.before),
        next: beside(queue.next, text.after),
      }}
      actions={[
        ...when(
          mayRevise &&
            isPlaced &&
            ((!blocked && !!revisions.data?.outstanding.length) || !!pending),
          {
            label: change.edit,
            icon: <Pencil aria-hidden />,
            link: <Link to="/orders/$order/edit" params={{ order: name }} />,
          },
        ),
        ...when(
          isReleased &&
            can("orders.fulfil") &&
            (!here || items.length > 0 || order.label === "booked"),
          {
            label: text.printSlip,
            icon: <Printer aria-hidden />,
            onAction: () => slips.print([id], here && items.length ? { items } : undefined),
          },
        ),
        ...when(returns.available, {
          label: returns.refund ? afterSale.start : afterSale.goods,
          icon: <Undo2 aria-hidden />,
          link: <Link to="/orders/$order/returns" params={{ order: name }} />,
        }),
      ]}
      more={[
        [
          ...when((here || order.canChangeBeforeBalance) && can("orders.edit"), {
            label: address ? text.changeAddress : text.changeBuyer,
            icon: <MapPin aria-hidden />,
            onAction: () => setOpen("buyer"),
          }),
          ...when(status !== "started" && can("orders.edit"), {
            label: text.newLink,
            icon: <Link2 aria-hidden />,
            onAction: () => setOpen("new link"),
          }),
          ...when(canLeaveOut !== "none" && can("orders.edit"), {
            label: text.leaveOut,
            icon: <PackageMinus aria-hidden />,
            onAction: () => setOpen("leave out"),
          }),
          ...when(collected !== undefined && can("orders.fulfil"), {
            label: collected ? text.not[collected.from] : "",
            icon: <RotateCcw aria-hidden />,
            onAction: async () => {
              const [parcel] = parcels;
              if (collected && parcel)
                await call("orders.step_back", { id, parcel: parcel.id, ...collected });
            },
          }),
        ],
        when(isPlaced && can("payments.read") && can("payments.refund") && !blocked, {
          label: text.cancel,
          icon: <XCircle aria-hidden />,
          onAction: () => setOpen("cancel"),
        }),
        history,
      ]}
      aside={<Beside order={order} latest={latest} contacts={contacts} erased={erased} />}
    >
      {pending && <Notice tone="waiting">{edits.waiting(momentInside(pending.until))}</Notice>}
      <div className="empty:hidden">
        <First
          key={order.revision}
          order={order}
          findNext={queue.findNext}
          counts={counts}
          onChoose={(counts) => setChosen({ revision: order.revision, counts })}
          onType={(isIt) => {
            isTyping.current = isIt;
          }}
          payment={payment}
        />
      </div>
      {hasRefunds && order.funding && (
        <Refunds order={order} funding={order.funding} query={refunds} />
      )}
      {can("payments.read") &&
        order.refundProblems.map((problem) => (
          <Notice key={problem} tone="bad">
            {problem}
          </Notice>
        ))}
      <div className="empty:hidden">
        <NewestNote about={{ kind: "order", collection: null, id }} />
      </div>
      <Stranded order={order} />
      <Requests order={order} />
      <Returns order={order} />
      {status !== "started" && <Claims order={order} query={claims} />}
      <SpareLabel order={order} />
      <JustDoneNotice />
      <ProposalHistory proposals={proposals} />
      <RevisionHistory history={changes} />
      <ParcelList order={order} onPrint={(parcel) => slips.print([id], { parcel })} />
      <Items order={order} />
      {order.funding && <Payments order={order} funding={order.funding} />}
      <Happened
        order={order}
        refunds={hasRefunds ? (refunds.data ?? []) : []}
        claims={claims.data ?? []}
        revisions={changes}
        proposals={proposals}
      />
      {slips.printout}
      {open === "buyer" && <ChangeBuyer order={order} onClose={close} />}
      {open === "new link" && <NewLink order={order} onClose={close} />}
      {open === "leave out" && <Return order={order} from="shelf" onClose={close} />}
      {open === "cancel" && <Cancel order={order} onClose={close} />}
    </Page>
  );
}
