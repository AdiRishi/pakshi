import type { OpenedOrder } from "pakshi";
import { Time } from "pakshi/react";
import type { ReactNode } from "react";

import { link, notice, quiet, strong } from "./parts";
import { heading, purchase, Row, side } from "./purchase";

/** Write these in the language of your site. */
const words = {
  expected: "We expect this in stock on",
  late: "This delivery is late.",
  undated: "We don't have a date yet.",
  gone: "We can't find this order",
  goneWhy:
    "The address isn't complete, or the order was deleted. Look for the link in the newest email about your order.",
  toPay: "We're waiting for your payment",
  held: "Your order is on hold. Please wait before paying.",
  paying: "We're checking your payment",
  received: "Deposit received",
  balance: "Balance",
  paid: "Paid",
  review: "Review balance",
  reviewEdit: "Review order change",
  retry: "Review payment and retry",
  declined: "Payment declined",
  checking: "Awaiting confirmation",
  check: "Check status",
  credit: "Credit",
  payingWhy: "You don't have to pay again. We'll email you when the money is here.",
  thanks: (name: string) => `Thank you, ${name}`,
  free: "No payment is needed for this order.",
  thanksWhy: "We have your order and your payment. We'll write to you when it is on its way.",
  thanksCollect:
    "We have your order and your payment. We'll write to you when you can come for it.",
  placedWhy:
    "We have your order. You pay when it arrives, and we'll write to you when it is on its way.",
  cashDue: "To pay at the door",
  dueAtDoor: (amount: string) => `To pay at the door: ${amount}`,
  ready: "Your order is ready",
  sent: "We sent your order on",
  partSent: "A part of your order is on its way",
  arrived: "Your order has arrived",
  partArrived: "A part of your order has arrived",
  handover: "Dispatched",
  progress: {
    sent: "On its way",
    delivered: "Delivered",
    back: "Returned to shop",
    lost: "Lost",
    refused: "Delivery refused",
  },
  pickup: "Pickup",
  reference: "Show your order number at pickup",
  wait: "Wait for the pickup email before you visit.",
  pickedUp: "Collected",
  notArrived: "Your parcel didn't reach you",
  notArrivedWhy: "We know about it and will get in touch with you.",
  again: "We're sending your order again",
  againWhy: "The first parcel didn't reach you. We'll write to you when the new one is on its way.",
  parcel: (number: number) => `Parcel ${number}`,
  later: "This comes in another parcel:",
  notSent: (count: number) => `${count} left out`,
  collected: "You have collected your order",
  cancelled: "Your order is cancelled",
  pay: (amount: string) => `Pay ${amount}`,
  track: "See where it is",
  tracking: "Tracking number",
  order: (number: string) => `Order ${number}`,
  returned: (count: number) => `${count} came back`,
  discount: (code: string) => `Discount with ${code}, taken off above`,
  delivery: "Delivery",
  cash: "Cash on delivery",
  total: "Total",
  invoice: "Invoice",
  credit_note: "Credit note",
  history: "Payment history",
  refunded: "Refunded",
  goingBack: "Refund pending",
  disputed: "Disputed",
  retained: "Net paid",
  tax: "Included tax",
  purpose: { deposit: "Deposit", balance: "Balance payment", full: "Payment", cash: "Cash" },
  original: (number: string) => `Original order ${number}`,
  replacement: (number: string) => `Exchange order ${number}`,
  difference: "Price difference",
  leftOut: "The name, the address and the tracking are only here for 30 days.",
  signIn: "Sign in to see everything",
  goesTo: "It goes to",
  shop: "Go to the shop",
};

/** What matters now: the heading, and a sentence below it if there is more to say. */
function newsIn(order: OpenedOrder): readonly [ReactNode, string?] {
  const { news, number, collect, buyerName, parcels } = order;
  if (news === "held") return [words.held];
  if (order.checking.minorUnits) return [words.paying, words.payingWhy];
  if (order.declined) return [words.declined];
  if (order.deposit && order.paid.minorUnits && order.toPay) return [words.thanks(buyerName ?? "")];
  const sentAt = parcels.findLast(({ state }) => state === "sent")?.sentAt;
  switch (news) {
    case "to_pay":
      return [words.toPay];
    case "paying":
      return [words.paying, words.payingWhy];
    case "thanks":
      return [
        words.thanks(buyerName ?? ""),
        order.total.minorUnits === 0 ? words.free : collect ? words.thanksCollect : words.thanksWhy,
      ];
    case "placed":
      return [words.thanks(buyerName ?? ""), words.placedWhy];
    case "ready":
      return [words.ready];
    case "part_sent":
      return [words.partSent];
    case "sent":
      return [
        <>
          {words.sent} {sentAt && <Time value={sentAt} show="date" />}
        </>,
      ];
    case "part_arrived":
      return [words.partArrived];
    case "arrived":
      return [words.arrived];
    case "not_arrived":
      return [words.notArrived, words.notArrivedWhy];
    case "again":
      return [words.again, words.againWhy];
    case "collected":
      return [words.collected];
    case "cancelled":
      return [words.cancelled];
    case "nothing":
      return [words.order(number)];
  }
}

/** `order` is what `openOrder` gives, from the loader of your page. */
export function Order({ order }: { readonly order: OpenedOrder | null }) {
  if (!order)
    return (
      <div data-block="order" className="grid max-w-xl content-start gap-6">
        <h1 className="m-0 text-3xl font-semibold">{words.gone}</h1>
        <p className={notice}>{words.goneWhy}</p>
        <a href="/" className={link}>
          {words.shop}
        </a>
      </div>
    );
  const { number, status, lines, discount, delivery, fee, total, refunded, goingBack, due } = order;
  const { toPay, toCome, collect, address, parcels, leftOut } = order;
  const pickedUp = collect && status === "collected" && parcels[0];
  const [title, why] = newsIn(order);
  const { paid, checking, credit, declined, deposit } = order;
  const waiting = !order.held && (checking.minorUnits > 0 || order.news === "paying");
  const { receipts, tax, disputed, retained } = order;
  const split = deposit && paid.minorUnits === deposit.minorUnits && due && due.minorUnits > 0;
  const cash = order.payBy === "cash";
  const panel =
    !cash &&
    (toPay ||
      waiting ||
      order.held ||
      (order.news === "thanks" && !collect && total.minorUnits > 0) ||
      credit.minorUnits > 0);

  return (
    <div data-block="order" className={purchase}>
      <div className="grid min-w-0 gap-4">
        <h1 className="m-0 text-3xl font-semibold wrap-anywhere">{title}</h1>
        {order.editUrl && (
          <a href={order.editUrl} className={strong}>
            {words.reviewEdit}
          </a>
        )}
        {why !== undefined && <p className="m-0">{why}</p>}
        {lines.map((line) => (
          <StockNotice key={line.id} line={line} />
        ))}
        {panel && (
          <>
            {total.minorUnits > 0 &&
              !refunded.minorUnits &&
              !goingBack.minorUnits &&
              !disputed.minorUnits && (
                <progress
                  aria-label={words.paid}
                  className="accent-primary h-3 w-full"
                  value={paid.minorUnits}
                  max={total.minorUnits}
                />
              )}
            <dl className="m-0">
              {(toPay || waiting) && <Row name={words.total} amount={total.text} />}
              {paid.minorUnits > 0 && (
                <Row name={split ? words.received : words.paid} amount={paid.text} />
              )}
              {checking.minorUnits > 0 && <Row name={words.checking} amount={checking.text} />}
              {due && due.minorUnits > 0 && !waiting && (
                <Row name={words.balance} amount={due.text} />
              )}
              {credit.minorUnits > 0 && <Row name={words.credit} amount={credit.text} />}
            </dl>
          </>
        )}
        {order.checkUrl ? (
          <form method="post" action={order.checkUrl}>
            <button type="submit" className={quiet}>
              {words.check}
            </button>
          </form>
        ) : (
          toPay && (
            <a href={toPay.url} className={strong}>
              {declined ? words.retry : split ? words.review : words.pay(toPay.amount.text)}
            </a>
          )
        )}
        {cash && !parcels.length && due && due.minorUnits > 0 && (
          <p className="m-0">{words.dueAtDoor(due.text)}</p>
        )}
        {collect && !order.held && status !== "cancelled" && (
          <section className="grid gap-3">
            <h2 className={heading}>{words.pickup}</h2>
            {pickedUp ? (
              <p className="m-0">
                {words.pickedUp} <Time value={pickedUp.sentAt} />
              </p>
            ) : (
              <>
                <p className="m-0 whitespace-pre-line">{collect.place}</p>
                {collect.isReady ? (
                  <p className={notice}>
                    {words.reference} <strong>{number}</strong>
                  </p>
                ) : (
                  <p className="m-0">{words.wait}</p>
                )}
              </>
            )}
          </section>
        )}
        {!collect &&
          parcels
            .toSorted((a, b) => Number(stranded(a)) - Number(stranded(b)) || b.number - a.number)
            .map((parcel) => (
              <AboutParcel
                key={parcel.number}
                parcel={parcel}
                explain={order.news !== "not_arrived"}
              />
            ))}
        {status === "part_sent" && toCome.length > 0 && (
          <section className="grid gap-3">
            <p className="m-0">{words.later}</p>
            <Things things={toCome} />
          </section>
        )}
        {(receipts.length > 1 || (cash && receipts.length > 0 && parcels.length > 1)) && (
          <section className="border-border grid gap-3 border-t pt-4">
            <h2 className={heading}>{words.history}</h2>
            {receipts.map((receipt, index) => (
              <dl key={index} className="m-0">
                <Row
                  name={words.purpose[receipt.purpose]}
                  help={
                    <>
                      {receipt.parcel && words.parcel(receipt.parcel)}{" "}
                      {receipt.paidAt && <Time value={receipt.paidAt} />}
                    </>
                  }
                  amount={receipt.amount.text}
                />
                <Adjustments payment={receipt} />
              </dl>
            ))}
          </section>
        )}
        {order.exchanges.map(({ kind, number, url, difference }) => (
          <section key={number} className="border-border border-t pt-4">
            <h2 className={heading}>
              {url ? (
                <a className={link} href={url}>
                  {words[kind](number)}
                </a>
              ) : (
                words[kind](number)
              )}
            </h2>
            <dl className="m-0">
              <Row name={words.difference} amount={difference.text} />
            </dl>
          </section>
        ))}
        <a href="/" className={link}>
          {words.shop}
        </a>
      </div>
      <div className={side}>
        <section className="grid gap-3">
          <h2 className={heading}>{words.order(number)}</h2>
          <dl className="divide-border border-border m-0 divide-y border-y">
            {lines.map(({ id, quantity, cancelled, returned, total: amount, ...line }) => (
              <Row
                key={id}
                name={nameOf(line)}
                help={[
                  quantity > 1 && `× ${quantity}`,
                  cancelled > 0 && status !== "cancelled" && words.notSent(cancelled),
                  returned > 0 && words.returned(returned),
                ]
                  .filter(Boolean)
                  .join(", ")}
                amount={amount.text}
              />
            ))}
            <Row name={collect ? words.pickup : words.delivery} amount={delivery.text} />
            {fee && <Row name={words.cash} amount={fee.text} />}
            <Row
              name={words.total}
              help={discount ? words.discount(discount.code) : ""}
              amount={total.text}
            />
            {tax && <Row name={words.tax} amount={tax.text} />}
            {!panel && paid.minorUnits > 0 && <Row name={words.paid} amount={paid.text} />}
            {cash && parcels.length > 0 && due && due.minorUnits > 0 && (
              <Row name={words.cashDue} amount={due.text} />
            )}
            <Adjustments payment={order} />
            {(refunded.minorUnits > 0 || disputed.minorUnits > 0) && (
              <Row name={words.retained} amount={retained.text} />
            )}
          </dl>
          {order.documents.map(({ id, kind, number, url, credit }) => (
            <div key={id}>
              <a href={url} className={link}>
                {words[kind]} {number}
              </a>
              {credit && (
                <>
                  {" "}
                  · {credit.amount.text}
                  <br />
                  {words.tax} {credit.tax.text}
                </>
              )}
            </div>
          ))}
        </section>
        {address && status !== "cancelled" && (
          <section className="grid gap-2">
            <h2 className="m-0 text-xl font-semibold">{words.goesTo}</h2>
            <address className="not-italic">
              {address.lines.map((line) => (
                <bdi key={line} className="block">
                  {line}
                </bdi>
              ))}
            </address>
          </section>
        )}
        {leftOut && (
          <p className={notice}>
            <span>{words.leftOut}</span>
            {leftOut.signInUrl !== null && (
              <a href={leftOut.signInUrl} className={link}>
                {words.signIn}
              </a>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

function Adjustments({
  payment,
}: {
  readonly payment: Pick<OpenedOrder, "refunded" | "goingBack" | "disputed">;
}) {
  const { refunded, goingBack, disputed } = payment;
  return (
    <>
      {refunded.minorUnits > 0 && <Row name={words.refunded} amount={refunded.text} />}
      {goingBack.minorUnits > 0 && <Row name={words.goingBack} amount={goingBack.text} />}
      {disputed.minorUnits > 0 && <Row name={words.disputed} amount={disputed.text} />}
    </>
  );
}

type Parcel = OpenedOrder["parcels"][number];

const stranded = ({ state }: Parcel) => state === "back" || state === "lost";

function AboutParcel({ parcel, explain }: { readonly parcel: Parcel; readonly explain: boolean }) {
  const { number, things, tracking, trackingUrl, courier, state, history, sentAt, due } = parcel;
  const isComing = state === "sent" || state === "refused";
  const update = (state: string, at: Date, index: number) => (
    <li key={index} className="flex flex-wrap justify-between gap-x-3 gap-y-1">
      {state} <Time value={at} options={{ dateStyle: "medium", timeStyle: "short" }} />
    </li>
  );
  return (
    <section className="border-border grid gap-3 border-t pt-4">
      <h2 className={`${heading} flex flex-wrap items-center justify-between gap-2`}>
        {words.parcel(number)}
        <span className="bg-muted rounded-full px-3 py-1 text-sm font-medium">
          {words.progress[state]}
        </span>
      </h2>
      <Things things={things} />
      {(courier || tracking) && (
        <p className="m-0">
          {courier ?? words.tracking}
          {tracking && (
            <>
              : <bdi>{tracking}</bdi>
            </>
          )}
        </p>
      )}
      {isComing && trackingUrl && (
        <a href={trackingUrl} rel="noreferrer" className={`${quiet} justify-self-start`}>
          {words.track}
        </a>
      )}
      {due && <p className="m-0">{words.dueAtDoor(due.text)}</p>}
      {explain && (state === "refused" || parcel.isUndecided) && (
        <p className="m-0">{words.notArrivedWhy}</p>
      )}
      <ol className="m-0 grid list-none gap-2 p-0 text-sm tabular-nums">
        {history
          .toReversed()
          .map(({ state, at }, index) => update(words.progress[state], at, index))}
        {update(words.handover, sentAt, history.length)}
      </ol>
    </section>
  );
}

interface Thing {
  readonly title: string;
  readonly options: { readonly [name: string]: string };
}
const nameOf = ({ title, options }: Thing) => [title, ...Object.values(options)].join(", ");

const Things = ({
  things,
}: {
  readonly things: readonly (Thing & { readonly quantity: number })[];
}) => (
  <ul className="m-0 pl-5">
    {things.map(({ quantity, ...thing }, index) => (
      <li key={index}>
        {nameOf(thing)}
        {quantity > 1 && ` × ${quantity}`}
      </li>
    ))}
  </ul>
);

function StockNotice({ line }: { line: OpenedOrder["lines"][number] }) {
  const { comesOn, waiting, late, missing } = line;
  const about = (quantity: number, message: ReactNode) => (
    <p className={notice}>
      {nameOf(line)} × {quantity}. {message}
    </p>
  );
  return (
    <>
      {comesOn &&
        about(
          waiting - late,
          <>
            {words.expected} <Time value={comesOn} />.
          </>,
        )}
      {late > 0 && about(late, words.late)}
      {missing > 0 && about(missing, words.undated)}
    </>
  );
}
