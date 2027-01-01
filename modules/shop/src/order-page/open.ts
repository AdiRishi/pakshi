import { Accounts, CurrentAccount } from "@repo/accounts";
import { day } from "@repo/definition/time";
import { signInPage, wireDate, wireMoney } from "@repo/definition/wire";
import { invoices } from "@repo/invoices/contract";
import { ask, Call, Database, rowsOf, Site, Refusal, transaction } from "@repo/module/runtime";
import { confirmedRefund } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import { zipWith } from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { isTheirs } from "../cart/owner.ts";
import { type OpenedOrder, sharedOrderFields, type ShopInput } from "../contract/index.ts";
import { allocationsFor, outstandingCredit } from "../orders/allocations.ts";
import { bringsCash } from "../orders/cash.ts";
import { placeOf } from "../orders/emails.ts";
import { funding } from "../orders/funding.ts";
import { hasLeft, isOut, isStranded, type ParcelRow, parcelsOf } from "../orders/parcels.ts";
import { presentOrder } from "../orders/present.ts";
import { latestProposal } from "../orders/proposals.ts";
import { creditsOn } from "../orders/refunds.ts";
import { requestsOf, returnsFor, receivedByParcel } from "../orders/requests.ts";
import { buyerReturns } from "../orders/returned.ts";
import { costOf, findOrders, linesOf, type OrderRow } from "../orders/rows.ts";
import { paymentPurpose } from "../rules/settlement.ts";
import { shopOfSite } from "../site.ts";
import { recordRequest } from "../staff/requests.ts";
import { newsOf, toComeOf } from "./news.ts";
import { builtInOrderUrl, orderUrl } from "./url.ts";

/** How long a link shows who the buyer is, once the last of the order was sent or arrived, or it was cancelled. */
const showsAllFor = 30 * day;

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

function isLongOver(order: OrderRow, parcels: readonly ParcelRow[], now: number) {
  const { status, cancelled_at: cancelledAt, fulfilment_state: state } = order;
  const isDone = state === "sent" || state === "delivered";
  const moves = parcels
    .filter(isOut)
    .map((one) => (one.state === "delivered" ? one.reported_at : null) ?? one.sent_at ?? 0);
  const lastMove = isDone && moves.length ? Math.max(...moves) : null;
  const endedAt = status === "cancelled" ? cancelledAt : lastMove;
  return endedAt !== null && endedAt + showsAllFor <= now;
}

/** Where the buyer signs in, and comes back to their order. */
const signInFor = Effect.fnUntraced(function* (order: string) {
  const { accounts, pages } = (yield* Call).release.definition;
  if (!accounts) return null;
  const url = new URL(pages.signIn ?? signInPage, (yield* Site).address);
  url.searchParams.set("returnTo", order);
  return url.href;
});

const readExchanges = rowsOf(
  Schema.Struct({
    original: Schema.BooleanFromBit,
    number: Schema.String,
    difference: Schema.Int,
    link: Schema.String,
    language: Schema.String,
  }),
);

const exchangesOf = Effect.fnUntraced(function* (order: OrderRow) {
  const { sql } = yield* Database;
  const { id } = order;
  const rows = yield* readExchanges(sql`SELECT o.id = c.order_id AS original,
    o.reference AS number, c.difference, o.link, o.language
    FROM shop_claims c JOIN shop_order_details o ON o.id = CASE
      WHEN c.order_id = ${id} THEN c.replacement ELSE c.order_id END
    WHERE (c.order_id = ${id} OR c.replacement = ${id})
      AND o.placed_at IS NOT NULL AND o.person_id = ${order.person_id}
      AND o.account_id IS ${order.account_id} AND o.guest IS ${order.guest}
    ORDER BY c.at, c.id`);
  if (!rows.length) return [];
  const owner =
    (yield* Call).visitor !== null && ((yield* isTheirs)(order) || (yield* isOwner(order)));
  return yield* Effect.forEach(rows, (row) =>
    Effect.gen(function* () {
      return {
        kind: row.original ? "original" : "replacement",
        number: row.number,
        difference: wireMoney(row.difference, order.currency),
        url: owner ? (yield* orderUrl(row)).href : null,
      } satisfies OpenedOrder["exchanges"][number];
    }),
  );
});

const documentsOf = Effect.fnUntraced(function* ({ id, currency }: OrderRow) {
  const documents = yield* ask(invoices, "available", { source: "shop", sourceId: id });
  const credits = documents.flatMap((document) =>
    document.kind === "credit_note" ? [document.id] : [],
  );
  const notes = credits.length ? yield* creditsOn(credits) : [];
  return documents.map((document) => {
    const note = notes.find((item) => item.document === document.id);
    const credit = note
      ? { amount: wireMoney(note.amount, currency), tax: wireMoney(note.tax, currency) }
      : null;
    return { ...document, credit };
  });
});

/** Everything that the page of an order says to whoever is there. */
export const describeOrder = Effect.fnUntraced(function* (order: OrderRow) {
  const lines = (yield* linesOf([order.id])).get(order.id) ?? [];
  const all = (yield* parcelsOf([order.id])).get(order.id) ?? [];
  const presented = yield* presentOrder(order, lines, all);
  const { buyer, address, parcels, due } = presented;
  const shown = Struct.pick(presented, sharedOrderFields);
  const now = yield* Clock.currentTimeMillis;
  const isShort = isLongOver(order, all, now) && !(yield* isOwner(order));
  const payments = yield* ask(orderMoney, "of", { order: order.id });
  const funds = funding(order, shown.total.$money[0], payments);
  const money = (amount: number) => wireMoney(amount, order.currency);
  const seen = zipWith(parcels, all.filter(hasLeft), (parcel, row) => ({
    ...parcel,
    ...(isShort && { tracking: null, trackingUrl: null }),
    due: due && bringsCash(row) && row.collect ? money(row.collect) : null,
    isUndecided: isStranded(row) && row.decided === null,
  }));
  const { tax, delivery } = costOf(lines);
  const receipts = funds.receipts.filter((p) => p.amount > 0);
  const privateDetails = !isShort && order.person_id !== null;
  const edit = privateDetails ? yield* latestProposal(order.id, now) : null;
  const requests = privateDetails ? yield* requestsOf(order.id) : [];
  const known = {
    ...(privateDetails &&
      (requests.length || (yield* Call).release.definition.shop?.returns) && {
        returnRequests: yield* returnsFor(
          order,
          lines,
          all,
          receivedByParcel(yield* buyerReturns(order.id)),
          requests,
          "buyer",
          now,
        ),
      }),
    ...shown,
    edit,
    editUrl: edit?.status === "pending" ? builtInOrderUrl(order.link, shown.url).href : null,
    tax: tax === null ? null : money(tax),
    retained: money(funds.retained),
    disputed: money(funds.disputed),
    receipts: privateDetails
      ? receipts.map<OpenedOrder["receipts"][number]>((payment) => ({
          purpose: paymentPurpose(order, payment),
          parcel: all.find((row) => row.cash_payment === payment.id)?.number ?? null,
          paidAt: payment.paidAt === null ? null : wireDate(new Date(payment.paidAt)),
          amount: money(payment.amount),
          refunded: money(confirmedRefund(payment)),
          goingBack: money(payment.goingBack),
          disputed: money(payment.disputed),
        }))
      : [],
    documents: privateDetails ? yield* documentsOf(order) : [],
    exchanges: privateDetails ? yield* exchangesOf(order) : [],
    buyerName: isShort ? null : buyer.name,
    address: isShort ? null : address,
    parcels: [
      ...seen.filter((parcel) => !isStranded(parcel)),
      ...seen.filter((parcel) => isStranded(parcel)),
    ],
    leftOut: isShort ? { signInUrl: yield* signInFor(shown.url) } : null,
    paid: money(funds.paid),
    deposit: order.deposit === null ? null : money(order.deposit),
    credit: money(outstandingCredit(payments, yield* allocationsFor([order.id]))),
    due: order.pay_by === "cash" || order.status === "cancelled" ? due : money(funds.due),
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
          place: placeOf(order, delivery.title),
          isReady: !funds.held && shown.status === "paid" && order.fulfilment_state === "packed",
        }
      : null,
  };
  const toCome = toComeOf(known);
  return { ...known, toCome, news: newsOf(known, toCome) } satisfies OpenedOrder;
});

export const buyerRequest = Effect.fn("shop.orders.requestReturn")(function* ({
  link,
  ...input
}: ShopInput<"shop.orders.requestReturn">) {
  yield* shopOfSite;
  const order = yield* orderOfLink(link);
  const missing = new Refusal({ code: "not_found", message: "This order link is unavailable." });
  if (!order || order.person_id === null) return yield* missing;
  const parcels = (yield* parcelsOf([order.id])).get(order.id) ?? [];
  const now = yield* Clock.currentTimeMillis;
  if (isLongOver(order, parcels, now) && !(yield* isOwner(order))) return yield* missing;
  return yield* recordRequest(order, parcels, "buyer", input, now);
}, transaction);

export const getOrder = Effect.fn("shop.orders.get")(function* ({
  link,
}: ShopInput<"shop.orders.get">) {
  yield* shopOfSite;
  const order = yield* orderOfLink(link);
  return order && (yield* describeOrder(order));
});
