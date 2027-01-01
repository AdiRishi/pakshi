import { math } from "@repo/definition/numbers/site";
import { StaffRefusal } from "@repo/staff-client";

import type { Answer } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useCan } from "../../../shell/me.ts";
import type { Order } from "../../data.ts";
import type { Parcel } from "../parcel-list.tsx";
import { words } from "./words.ts";

/** A refusal about the order, and not about the person who asks. */
export const isAboutOrder = (error: Error | null): error is StaffRefusal =>
  error instanceof StaffRefusal && (error.code === "condition" || error.code === "invalid");

const hasLostRight = (error: Error | null) =>
  error instanceof StaffRefusal && error.code === "not_allowed";

/**
 * What a step has to review. Something that staff sent without an answer can be the reason why the
 * Runtime reviews it no more, so that takes its place. Whoever may not see it any longer gets neither
 * that nor what was read before.
 */
export function toReview<Data, Query extends { data: Data | undefined; error: Error | null }>(
  query: Query,
  sent: Data | undefined,
) {
  if (isAboutOrder(query.error)) return { ...query, data: query.data ?? sent };
  return hasLostRight(query.error) ? { ...query, data: undefined } : query;
}

export type Inspection = Order["returns"][number];
export type Funding = NonNullable<Order["funding"]>;
export type Payment = Funding["payments"][number];
export const left = (payment: Payment) =>
  math.fromWire(payment.amount).minus(math.fromWire(payment.refunded)).units;

export const mayNeedManualRefund = ({ wasByHand, byHandAt }: Answer<"orders.prepare_cancel">) =>
  wasByHand || byHandAt !== null;

export const awaitingCreditNumber = ({
  credits,
}: Pick<Answer<"orders.refunds">[number], "credits">) =>
  credits.some((note) => note.number === null);

export const lateParcel = (order: Order, payment: string) =>
  order.parcels.find((parcel) => parcel.latePaymentId === payment);

export function useReceiptName(order: Order) {
  const text = useWords(words);
  return (payment: Payment) => {
    const purpose = text.purpose[payment.purpose];
    const parcel = lateParcel(order, payment.id);
    return parcel ? `${purpose} · ${text.parcel(parcel.number)}` : purpose;
  };
}

export function toInspect<Line extends Pick<Order["lines"][number], "id">>(
  order: { readonly lines: readonly Line[] },
  parcel: Pick<Parcel, "things">,
  buyer: boolean,
) {
  return order.lines.flatMap((line) => {
    const item = parcel.things.find((one) => one.line === line.id);
    if (!item) return [];
    const quantity = buyer ? item.returnable : item.quantity - item.returned;
    return quantity > 0 ? [{ line, quantity, unfit: item.unfit }] : [];
  });
}

export const useOptions = (order: Order) => optionsOf(order, useCan());
export type Options = ReturnType<typeof optionsOf>;

export function optionsOf(order: Order, can: ReturnType<typeof useCan>) {
  const edit = can("orders.edit");
  const fulfil = can("orders.fulfil");
  const read = can("payments.read");
  const refund = read && can("payments.refund");
  const canReserve = order.status !== "cancelled" && order.funding?.disputed.$money[0] === 0;
  const exchange =
    canReserve && edit && read && (order.payBy === "online" || order.paidAt !== null);
  const replace = canReserve && edit && fulfil && order.address !== null;
  const open = order.parcels.filter((parcel) => parcel.decided === null);
  const buyer = edit
    ? order.parcels.filter(
        (parcel) =>
          (parcel.canReturnLate ||
            (parcel.decided === null &&
              (parcel.state === "sent" || parcel.state === "delivered"))) &&
          toInspect(order, parcel, true).length > 0,
      )
    : [];
  const carrier = open.filter(({ state, things, isUnseen }) =>
    state === "back"
      ? (edit && !isUnseen) || fulfil
      : fulfil &&
        order.status !== "collected" &&
        (state === "sent" || state === "refused" || state === "delivered") &&
        things.every((item) => !item.returned),
  );
  const lost = replace ? open.filter(({ state }) => state === "lost") : [];
  const credit = order.funding?.credit.$money[0];
  const goodwill =
    refund && order.funding
      ? order.funding.payments.filter(
          (p) =>
            ((order.status !== "cancelled" && order.paidAt !== null) || lateParcel(order, p.id)) &&
            p.state === "paid" &&
            left(p) > 0 &&
            !p.goingBack.$money[0] &&
            (!credit || p.credit.$money[0] > 0),
        )
      : [];
  const pending = order.returns.filter((one) => one.inspected && one.resolution === null);
  const canRefund = (from: Inspection["from"]) =>
    refund &&
    Boolean(order.funding?.payments.some((p) => p.state === "paid" && left(p) > 0)) &&
    (from === "buyer" || order.canRefundUnsent);
  const canExchange = (from: Inspection["from"]) => exchange && from === "buyer";
  return {
    buyer,
    carrier,
    lost,
    goodwill,
    pending,
    canRefund,
    canExchange,
    replace,
    refund,
    available: Boolean(
      order.returnRequests?.offers.length ||
      order.returnRequests?.requests.some(
        (row) => row.state === "pending" || row.state === "approved",
      ) ||
      buyer.length ||
      carrier.length ||
      lost.length ||
      goodwill.length ||
      pending.some((one) => canRefund(one.from) || canExchange(one.from)),
    ),
  };
}
