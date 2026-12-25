import type { WhyNoTax } from "@repo/invoices/rules";

import { owed, owedFor, type Books } from "./books.ts";
import { sum } from "./money.ts";

/*
 * An order and what belongs to it. Nothing here is typed by a person: what the buyer owes, whether
 * it is paid, and how far it is sent all follow from the lines, the parcels and the money.
 */

export interface OrderLine {
  readonly id: string;
  readonly kind: "item" | "delivery" | "fee";
  readonly variantId: string | null;
  readonly productId: string | null;
  readonly title: string;
  /** As it was ordered. It never changes: pieces that go are counted below. */
  readonly quantity: number;
  /** What one piece cost without tax, before discounts, for the documents. */
  readonly unitNet: number;
  readonly noTax: WhyNoTax | null;
  /** Money for later. Nobody packs it. */
  readonly giftCard: boolean;
  readonly books: Books;
  /** Pieces that were taken off before they were sent. */
  readonly cancelled: number;
  /** Pieces that came back and were credited. */
  readonly returned: number;
  /** Pieces that were credited and stay with the buyer, such as a stained shirt. */
  readonly writtenOff: number;
  /** Pieces that go out again for nothing, in place of ones that arrived wrong. */
  readonly replaced: number;
  /** The return that this line was added for, as the other size of an exchange. */
  readonly exchangeFor: string | null;
}

export type ParcelState =
  | "packed"
  | "sent"
  | "delivered"
  | "refused"
  | "back"
  | "lost"
  | "cancelled";

export interface Parcel {
  readonly id: string;
  readonly state: ParcelState;
  readonly lines: readonly { readonly lineId: string; readonly units: number }[];
  /** Cash that the courier collects at the door. It is fixed when the parcel is packed, because the label says it. */
  readonly collect: number;
  /** Whether its things went back on the shelf when it came back. */
  readonly restocked: boolean;
}

/** The states that may follow each state. */
type Next<State extends string> = { readonly [From in State]: readonly State[] };

/**
 * What may follow each state of a parcel. A courier can correct a report: a refused parcel is
 * delivered the next day, a delivery was reported by mistake, a lost parcel turns up at the
 * warehouse. A parcel that is back or lost counts as not sent.
 */
export const afterParcel: Next<ParcelState> = {
  packed: ["sent", "delivered", "cancelled"],
  sent: ["delivered", "refused", "lost"],
  refused: ["delivered", "back", "lost"],
  delivered: ["refused"],
  lost: ["back"],
  back: [],
  cancelled: [],
};

export type ReturnState = "requested" | "approved" | "received" | "refused" | "cancelled";

/**
 * A buyer gives something back, or says that it arrived wrong. `wants` is what they get for it, and
 * `comesBack` whether the thing travels. A stained shirt that the buyer keeps for their money back is
 * `wants: "refund"` with `comesBack: false`.
 */
export interface Return {
  readonly id: string;
  readonly state: ReturnState;
  readonly wants: "refund" | "credit" | "exchange" | "resend";
  readonly comesBack: boolean;
  readonly lines: readonly {
    readonly lineId: string;
    readonly units: number;
    readonly received: number;
    readonly damaged: number;
  }[];
}

export const afterReturn: Next<ReturnState> = {
  requested: ["approved", "refused", "cancelled"],
  approved: ["received", "cancelled"],
  received: [],
  refused: [],
  cancelled: [],
};

/** Somebody still has to do something about it: decide, or count what arrives. */
export const isOpen = (one: Return) =>
  one.state === "requested" || (one.state === "approved" && one.comesBack);

export interface Order {
  readonly id: string;
  /** `null` until it is placed. */
  readonly number: string | null;
  readonly status: "draft" | "placed" | "cancelled";
  /** A draft keeps its stock, its code and its gift card until then. */
  readonly heldUntil: number | null;
  readonly includesTax: boolean;
  /** When the invoice is made: for each parcel when it leaves, or also as soon as the order is paid in full. */
  readonly invoiceWhen: "sent" | "paid_or_sent";
  /** Goods may leave before the money is there, as with cash on delivery or an invoice. */
  readonly sendsUnpaid: boolean;
  readonly lines: readonly OrderLine[];
  readonly parcels: readonly Parcel[];
  readonly returns: readonly Return[];
}

/** The money of an order, as the payments and the credit accounts say it. */
export interface MoneyOf {
  /** What arrived, by any way to pay. */
  readonly paid: number;
  /** What went back or is on its way back, whoever started it. */
  readonly back: number;
  /** Paid with a gift card or store credit. */
  readonly creditUsed: number;
  /** Given back as store credit. */
  readonly creditGiven: number;
}

export const unitsIn = (order: Order, lineId: string, states: readonly ParcelState[]) =>
  sum(
    order.parcels
      .filter((parcel) => states.includes(parcel.state))
      .flatMap((parcel) =>
        parcel.lines.filter((line) => line.lineId === lineId).map((line) => line.units),
      ),
  );

/** The pieces of a line that returns have counted as arrived, whatever the buyer got for them. */
export const cameBack = (order: Order, lineId: string) =>
  sum(
    order.returns
      .filter((one) => one.state === "received")
      .flatMap((one) =>
        one.lines.filter((line) => line.lineId === lineId).map((line) => line.received),
      ),
  );

const leaves = (line: OrderLine) => line.kind === "item" && !line.giftCard;

/**
 * How many pieces of a line still have to go into a parcel: what was ordered and not cancelled, and
 * what goes out again for nothing, less what is in a parcel that isn't back, lost or unpacked.
 */
export const toSend = (order: Order, line: OrderLine) =>
  leaves(line)
    ? line.quantity -
      line.cancelled +
      line.replaced -
      unitsIn(order, line.id, ["packed", "sent", "delivered", "refused"])
    : 0;

/**
 * How many pieces of a parcel that is about to leave need an invoice. Pieces that an invoice names
 * already go first: one that was lost and is sent again, or one that replaces a broken one.
 */
export const toBill = (order: Order, line: OrderLine, units: number) => {
  const notGone =
    line.quantity -
    line.cancelled +
    line.replaced -
    unitsIn(order, line.id, ["sent", "delivered", "refused"]);
  return Math.min(
    line.books.unbilled.units,
    Math.max(0, units - (notGone - line.books.unbilled.units)),
  );
};

/** How many pieces the stock keeps for a line of a placed order: those to send, and those in a packed parcel. */
export const reserved = (order: Order, line: OrderLine) =>
  order.status === "placed" ? toSend(order, line) + unitsIn(order, line.id, ["packed"]) : 0;

/** A line that was added for an exchange whose old thing isn't counted yet. Nobody owes it so far. */
const awaitsExchange = (order: Order, line: OrderLine) =>
  line.exchangeFor !== null &&
  order.returns.some((one) => one.id === line.exchangeFor && isOpen(one));

export const totalOf = (order: Order) =>
  sum(order.lines.map((line) => owed(line.books, order.includesTax)));

export const netPaid = (money: MoneyOf) =>
  money.paid - money.back + money.creditUsed - money.creditGiven;

/** Above zero: the buyer owes this now. Below zero: the business owes it to the buyer. */
export const dueOf = (order: Order, money: MoneyOf) =>
  sum(
    order.lines
      .filter((line) => !awaitsExchange(order, line))
      .map((line) => owed(line.books, order.includesTax)),
  ) - netPaid(money);

/** What no invoice names yet although it is paid for: with `paid_or_sent`, an order that is paid in full is invoiced. */
export const unbilledAndPaid = (order: Order, money: MoneyOf) =>
  order.status === "placed" && order.invoiceWhen === "paid_or_sent" && dueOf(order, money) <= 0
    ? order.lines.filter(
        (line) =>
          !awaitsExchange(order, line) &&
          line.books.unbilled.units + owedFor(line.books.unbilled, order.includesTax) > 0,
      )
    : [];

export type PaymentState = "unpaid" | "part_paid" | "paid" | "to_refund";
export type FulfilmentState = "nothing_to_send" | "unsent" | "part_sent" | "sent" | "delivered";

export function stateOf(order: Order, money: MoneyOf) {
  const due = dueOf(order, money);
  const payment: PaymentState =
    due < 0 ? "to_refund" : due === 0 ? "paid" : netPaid(money) > 0 ? "part_paid" : "unpaid";
  const items = order.lines.filter(leaves);
  const waiting = sum(items.map((line) => toSend(order, line)));
  const packed = sum(items.map((line) => unitsIn(order, line.id, ["packed"])));
  const onTheWay = sum(items.map((line) => unitsIn(order, line.id, ["sent", "refused"])));
  const gone = sum(items.map((line) => unitsIn(order, line.id, ["sent", "delivered", "refused"])));
  const fulfilment: FulfilmentState =
    waiting + packed + gone === 0
      ? "nothing_to_send"
      : gone === 0
        ? "unsent"
        : waiting + packed > 0
          ? "part_sent"
          : onTheWay > 0
            ? "sent"
            : "delivered";
  return {
    payment,
    fulfilment,
    /** Nothing is left to do for anybody. */
    done:
      order.status === "placed" &&
      due === 0 &&
      !order.returns.some(isOpen) &&
      (fulfilment === "delivered" || fulfilment === "nothing_to_send"),
  };
}
