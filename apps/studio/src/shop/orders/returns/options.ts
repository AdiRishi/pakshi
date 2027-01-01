import type { Answer } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useCan } from "../../../shell/me.ts";
import type { Order } from "../../data.ts";
import type { Parcel } from "../parcel-list.tsx";
import { words } from "./words.ts";

export type Inspection = Order["returns"][number];
export type Funding = NonNullable<Order["funding"]>;
export type Payment = Funding["payments"][number];
export const left = (payment: Payment) => payment.amount.$money[0] - payment.refunded.$money[0];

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

export function useOptions(order: Order) {
  const can = useCan();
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
