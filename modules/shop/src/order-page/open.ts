import { Accounts, CurrentAccount } from "@repo/accounts";
import { signInPage, wireMoney } from "@repo/definition/wire";
import { invoices } from "@repo/invoices/contract";
import { ask, Call, Database, Site } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import { zipWith } from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { OpenedOrder, ShopInput } from "../contract/index.ts";
import { allocationsOf, outstandingCredit } from "../orders/allocations.ts";
import { bringsCash } from "../orders/cash.ts";
import { placeOf } from "../orders/emails.ts";
import { funding } from "../orders/funding.ts";
import { hasLeft, isOut, isStranded, type ParcelRow, parcelsOf } from "../orders/parcels.ts";
import { presentOrder } from "../orders/present.ts";
import { costOf, findOrders, linesOf, type OrderRow } from "../orders/rows.ts";
import { shopOfSite } from "../site.ts";
import { newsOf, toComeOf } from "./news.ts";

/** How long a link shows who the buyer is, once the last of the order was sent or arrived, or it was cancelled. */
const showsAllFor = 30 * 86_400_000;

/** The order of this link. One that is only being made has nothing to show yet. */
export const orderOfLink = Effect.fnUntraced(function* (link: string) {
  const { sql, hasModule } = yield* Database;
  if (!hasModule("shop")) return null;
  const [order] = yield* findOrders(sql`link = ${link} AND placed_at IS NOT NULL`);
  return order ?? null;
});

/** Whether its buyer is signed in here. What a guest ordered with their address is theirs too. */
const isOwner = Effect.fnUntraced(function* ({ account_id: buyer, email }: OrderRow) {
  const accountId = yield* (yield* CurrentAccount).id;
  if (accountId === null || buyer !== null) return accountId !== null && accountId === buyer;
  if ((yield* Call).release.definition.accounts?.join === "app") return false;
  const person = (yield* (yield* Accounts).describe([accountId])).get(accountId);
  return email !== null && person?.email?.toLowerCase() === email.toLowerCase();
});

const isLongOver = Effect.fnUntraced(function* (order: OrderRow, parcels: readonly ParcelRow[]) {
  const { status, cancelled_at: cancelledAt, fulfilment_state: state } = order;
  const isDone = state === "sent" || state === "delivered";
  const moves = parcels
    .filter(isOut)
    .map((one) => (one.state === "delivered" ? one.reported_at : null) ?? one.sent_at ?? 0);
  const lastMove = isDone && moves.length ? Math.max(...moves) : null;
  const endedAt = status === "cancelled" ? cancelledAt : lastMove;
  return endedAt !== null && endedAt + showsAllFor <= (yield* Clock.currentTimeMillis);
});

/** Where the buyer signs in, and comes back to their order. */
const signInFor = Effect.fnUntraced(function* (order: string) {
  const { accounts, pages } = (yield* Call).release.definition;
  if (!accounts) return null;
  const url = new URL(pages.signIn ?? signInPage, (yield* Site).address);
  url.searchParams.set("returnTo", order);
  return url.href;
});

/** Everything that the page of an order says to whoever is there. */
export const describeOrder = Effect.fnUntraced(function* (order: OrderRow) {
  const lines = (yield* linesOf([order.id])).get(order.id) ?? [];
  const all = (yield* parcelsOf([order.id])).get(order.id) ?? [];
  const presented = yield* presentOrder(order, lines, all);
  const { buyer, accountId: _, address, parcels, ...shown } = presented;
  const isShort = (yield* isLongOver(order, all)) && !(yield* isOwner(order));
  const payments = yield* ask(orderMoney, "of", { order: order.id });
  const funds = funding(order, shown.total.$money[0], payments);
  const money = (amount: number) => wireMoney(amount, order.currency);
  const seen = zipWith(parcels, all.filter(hasLeft), (parcel, row) => ({
    ...parcel,
    ...(isShort && { tracking: null, trackingUrl: null }),
    due: shown.due && bringsCash(row) && row.collect ? money(row.collect) : null,
    isUndecided: isStranded(row) && row.decided === null,
  }));
  const known = {
    ...shown,
    documents:
      isShort || order.person_id === null
        ? []
        : yield* ask(invoices, "available", { source: "shop", sourceId: order.id }),
    buyerName: isShort ? null : buyer.name,
    address: isShort ? null : address,
    parcels: [
      ...seen.filter((parcel) => !isStranded(parcel)),
      ...seen.filter((parcel) => isStranded(parcel)),
    ],
    leftOut: isShort ? { signInUrl: yield* signInFor(shown.url) } : null,
    paid: money(funds.paid),
    deposit: order.deposit === null ? null : money(order.deposit),
    credit: money(outstandingCredit(payments, yield* allocationsOf(order.id))),
    due: order.pay_by === "cash" || order.status === "cancelled" ? shown.due : money(funds.due),
    checking: money(funds.checking),
    checkUrl: funds.toCheck.length
      ? new URL(`/pakshi/order/${order.link}/check`, shown.url).href
      : null,
    declined: funds.declined,
    toPay: funds.toPay && { amount: money(funds.toPay.amount), url: funds.toPay.url },
    held: funds.held,
    refunded: money(funds.returned),
    goingBack: money(funds.goingBack),
    collect: order.collects
      ? {
          place: placeOf(order, costOf(lines).delivery.title),
          isReady: !funds.held && shown.status === "paid" && order.fulfilment_state === "packed",
        }
      : null,
  };
  const toCome = toComeOf(known);
  return { ...known, toCome, news: newsOf(known, toCome) } satisfies OpenedOrder;
});

export const getOrder = Effect.fn("shop.orders.get")(function* ({
  link,
}: ShopInput<"shop.orders.get">) {
  yield* shopOfSite;
  const order = yield* orderOfLink(link);
  return order && (yield* describeOrder(order));
});
