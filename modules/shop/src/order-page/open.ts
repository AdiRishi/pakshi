import { Accounts, CurrentAccount } from "@repo/accounts";
import { signInPage, wireMoney } from "@repo/definition/wire";
import { ask, Call, Database, Site } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { OpenedOrder, ShopInput } from "../contract/index.ts";
import { placeOf } from "../orders/emails.ts";
import { hasLeft, type ParcelRow, parcelsOf } from "../orders/parcels.ts";
import { presentOrder } from "../orders/present.ts";
import { costOf, findOrders, linesOf, type OrderRow } from "../orders/rows.ts";
import { shopOfSite } from "../site.ts";

/** How long a link shows who the buyer is, once all of the order is sent, or it is collected or cancelled. */
const showsAllFor = 30 * 86_400_000;

/** The order of this link. One that is only being made has nothing to show yet. */
export const orderOfLink = Effect.fnUntraced(function* (link: string) {
  const { sql } = yield* Database;
  const [order] = yield* findOrders(sql`link = ${link} AND status <> 'draft'`);
  return order ?? null;
});

/** Whether its buyer is signed in here. What a guest ordered with their address is theirs too. */
const isOwner = Effect.fnUntraced(function* ({ account_id: buyer, email }: OrderRow) {
  const accountId = yield* (yield* CurrentAccount).id;
  if (accountId === null || buyer !== null) return accountId !== null && accountId === buyer;
  const person = (yield* (yield* Accounts).describe([accountId])).get(accountId);
  return email !== null && person?.email?.toLowerCase() === email.toLowerCase();
});

const isLongOver = Effect.fnUntraced(function* (order: OrderRow, parcels: readonly ParcelRow[]) {
  const { status, cancelled_at: cancelledAt, fulfilment_state: state } = order;
  const isOut = state === "sent" || state === "delivered";
  const lastSentAt = isOut ? (parcels.findLast(hasLeft)?.sent_at ?? null) : null;
  const endedAt = status === "cancelled" ? cancelledAt : lastSentAt;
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
  // What staff wrote down by mistake never came, so nothing of it goes back.
  const real = payments.filter(({ isMistaken }) => !isMistaken);
  const back = real.reduce((sum, { refunded }) => sum + refunded, 0);
  const goingBack = real.reduce((sum, one) => sum + one.goingBack, 0);
  const open = payments.find(({ url }) => url !== null);
  return {
    ...shown,
    buyerName: isShort ? null : buyer.name,
    address: isShort ? null : address,
    parcels: isShort
      ? parcels.map((parcel) => ({ ...parcel, tracking: null, trackingUrl: null }))
      : parcels,
    leftOut: isShort ? { signInUrl: yield* signInFor(shown.url) } : null,
    toPay: open?.url ? { amount: wireMoney(open.amount, open.currency), url: open.url } : null,
    refunded: wireMoney(back - goingBack, order.currency),
    goingBack: wireMoney(goingBack, order.currency),
    collect: order.collects
      ? {
          place: yield* placeOf(order, costOf(lines).delivery.title),
          isReady: order.fulfilment_state === "packed",
        }
      : null,
  } satisfies OpenedOrder;
});

export const getOrder = Effect.fn("shop.orders.get")(function* ({
  link,
}: ShopInput<"shop.orders.get">) {
  yield* shopOfSite;
  const order = yield* orderOfLink(link);
  return order && (yield* describeOrder(order));
});
