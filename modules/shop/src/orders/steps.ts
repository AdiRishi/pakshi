import { Accounts } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { ask, Call, Database, Events, measure, readerFor, rowsOf } from "@repo/module/runtime";
import { type OrderPayment, orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { guestCart } from "../cart/owner.ts";
import { drop } from "../rules/books.ts";
import { giveBack, takeStock } from "../stock/change.ts";
import { forVisitors } from "../texts/index.ts";
import { carryOut } from "./carry-out.ts";
import { closeUnpaidAt } from "./close-unpaid.ts";
import { endHolds } from "./holds.ts";
import { creditOrderBalance, invoiceOrder } from "./invoice.ts";
import { countParcels, isStranded, parcelsOf, type ParcelRow } from "./parcels.ts";
import { presentOrder } from "./present.ts";
import { deliveredInstead, replacementStock } from "./replacements.ts";
import { writeSaleLines } from "./revisions.ts";
import {
  linesOf,
  hereOf,
  itemsIn,
  type LineRow,
  type OrderRow,
  poolHere,
  writeHere,
} from "./rows.ts";
import { emailBuyer } from "./tell-buyer.ts";
import { writeOrderTerms } from "./terms.ts";

/*
 * What can happen to an order. Each step runs in the transaction of whoever takes it, which has read the
 * order in the same transaction.
 */

export interface Described {
  readonly order: OrderRow;
  readonly lines: readonly LineRow[];
  readonly parcels: readonly ParcelRow[];
}

const readNumber = rowsOf(Schema.Struct({ number: Schema.Int, reference: Schema.String }));
const nextNumber = Effect.gen(function* () {
  const { sql } = yield* Database;
  // Two restores can share the same count and backup ID. Start a fresh series on first use.
  const restores = sql`(SELECT count(*) FROM pakshi_restores WHERE restored_at > 0)`;
  const [last] = yield* readNumber(sql`UPDATE shop_last_number SET restores = ${restores},
      series = CASE WHEN restores = ${restores} THEN series
        ELSE 'R' || hex(randomblob(5)) || '-' || hex(randomblob(5)) || '-' END,
      number = number + 1
    RETURNING number, series || number AS reference`);
  return last ?? (yield* Effect.die(new Error("The shop has no last number.")));
});

/**
 * They bought these things, so they are no longer in their cart. It is the cart that the order was
 * made of, or that of their account if they have signed in since.
 */
const emptyCart = Effect.fnUntraced(function* ({ id, account_id, guest }: OrderRow) {
  const { sql } = yield* Database;
  const owners = sql`SELECT owner FROM shop_carts
    WHERE order_id = ${id} OR owner = ${account_id ?? guestCart(guest)}`;
  const bought = sql`SELECT sum(quantity) FROM shop_order_lines o WHERE o.order_id = ${id}
    AND o.variant = shop_cart_lines.variant AND o.note = shop_cart_lines.note`;
  return [
    sql<object>`DELETE FROM shop_cart_lines WHERE owner IN (${owners}) AND quantity <= (${bought})`,
    sql<object>`UPDATE shop_cart_lines SET quantity = quantity - (${bought})
      WHERE owner IN (${owners}) AND (${bought}) IS NOT NULL`,
    sql<object>`UPDATE shop_carts SET order_id = NULL, code = NULL WHERE order_id = ${id}`,
  ];
});

/** What hasn't left of each line. */
const piecesHere = (lines: readonly LineRow[]) =>
  itemsIn(lines).map((line) => ({ variant: line.variant, units: hereOf(line) }));

/** Whoever is signed in, or else whom the site knows by the address, or somebody new. */
export const personOf = Effect.fnUntraced(function* ({
  account_id: account,
  email,
  name,
  phone,
  language,
}: Pick<OrderRow, "account_id" | "email" | "name" | "phone" | "language">) {
  if (account !== null) return account;
  return (yield* ask(accounts, "find_or_add", { email, name, phone, language })).id;
});

/**
 * The money is there or on its way, so the draft becomes an order with a number. Its things are out of
 * the stock from now on. Late money can bring the stock below zero, because others were faster: then
 * staff decide.
 */
export const placeOrder = Effect.fnUntraced(function* ({ order, lines }: Described) {
  const { sql } = yield* Database;
  const { id, email, name, phone, language } = order;
  const { number, reference } = yield* nextNumber;
  const person = yield* personOf(order);
  const account =
    (yield* Call).release.definition.accounts?.join === "app" && email
      ? yield* Accounts.use(({ findByEmail }) => findByEmail(email, { proven: true }))
      : null;
  const now = yield* Clock.currentTimeMillis;
  yield* carryOut([
    ...(order.staff_draft ? [] : yield* emptyCart(order)),
    ...(yield* endHolds(id)),
    ...(yield* takeStock(piecesHere(lines), { reason: "ordered", order: id })),
    sql`INSERT INTO shop_order_sales (order_id, quote_id, quoted_at, market, currency,
        promotion_id, code, promotion_discount, delivery_id, issuer_id, tax_terms, billing, lines)
      SELECT id, quote_id, quoted_at, market, currency, promotion_id, code, promotion_discount,
        delivery_id, issuer_id, tax_terms, draft_billing, ${writeSaleLines(lines)} FROM shop_orders WHERE id = ${id}`,
    sql`UPDATE shop_orders SET status = 'placed', draft_billing = NULL, number = ${number},
      issued_number = ${reference}, placed_at = ${now},
      person_id = ${person}, account_id = coalesce(account_id, ${account}), updated_at = ${now} WHERE id = ${id}`,
    ...writeOrderTerms(sql, {
      id,
      reference,
      email: email ?? "",
      name: name ?? "",
      phone,
      language,
    }),
    // The order commits its items without moving anything off the shelves.
    sql`UPDATE shop_order_lines SET to_send = quantity WHERE order_id = ${id} AND kind = 'item'`,
  ]);
  const say = forVisitors.in(yield* readerFor(language));
  yield* ask(orderMoney, "name", { order: id, title: say("order", { number: reference }) });
  const placed = {
    ...order,
    status: "placed",
    reference,
    placed_at: now,
    ...(order.pay_by === "cash" && { released_at: now }),
  } as const;
  if (placed.pay_by === "cash") yield* invoiceOrder(placed, lines, now);
  const { save } = yield* Events;
  yield* carryOut([
    sql`UPDATE shop_orders SET released_at = ${placed.released_at} WHERE id = ${id}`,
    ...(yield* save("order.placed", { order: yield* presentOrder(placed, lines, []) })),
  ]);
});

/** The money covers all of it. */
export const payOrder = Effect.fnUntraced(function* (
  { order, lines, parcels }: Described,
  { paidAt, amount }: { readonly paidAt: number; readonly amount: number },
) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const paid = { ...order, paid_at: paidAt, released_at: order.released_at ?? paidAt };
  if (paid.pay_by === "online" && !paid.paid_once) yield* invoiceOrder(paid, lines, paidAt);
  if (!order.paid_once)
    yield* measure({
      kind: "order.paid",
      order: order.id,
      at: paidAt,
      amount,
      currency: order.currency,
    });
  const waitingPickup =
    order.collects &&
    order.released_at === null &&
    parcels.find((parcel) => parcel.state === "packed" && parcel.told_at === null);
  yield* carryOut([
    sql`UPDATE shop_orders SET paid_at = ${paidAt}, released_at = coalesce(released_at, ${paidAt}),
      paid_once = 1, pay_until = NULL WHERE id = ${order.id}`,
    ...(waitingPickup
      ? [
          yield* emailBuyer(
            order.id,
            { about: "ready", parcel: waitingPickup.id },
            { canTakeBack: true },
          ),
        ]
      : []),
    ...(order.paid_once
      ? []
      : yield* save("order.paid", { order: yield* presentOrder(paid, lines, parcels) })),
  ]);
});

/**
 * It waits for its money until a time, and keeps its things out of the stock. The clock ends it then.
 * Without a time, the bank has it.
 */
export const awaitMoney = Effect.fnUntraced(function* ({ id }: OrderRow, until: number | null) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* carryOut([
    sql`UPDATE shop_orders SET paid_at = NULL, released_at = NULL, pay_until = ${until}, updated_at = ${now}
      WHERE id = ${id}`,
    ...(until === null ? [] : [yield* closeUnpaidAt(id, until)]),
  ]);
});

/** What came back in parcels that wait for a decision, and can still be sold. */
const fitIn = (parcels: readonly ParcelRow[], lines: readonly LineRow[]) =>
  parcels
    .filter((parcel) => isStranded(parcel) && parcel.decided === null)
    .flatMap(({ things }) => things)
    .map(({ line, quantity, unfit }) => ({
      variant: lines.find(({ id }) => id === line)?.variant ?? null,
      units: quantity - unfit,
    }));

/**
 * What is on its way comes back by itself, and staff say so when it does. The rest is in the stock again,
 * also what came back with a parcel before.
 */
export const cancelOrder = Effect.fnUntraced(function* (
  { order, lines, parcels }: Described,
  wasPaid: boolean,
  payments: readonly OrderPayment[] | "carrier" = [],
) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { id } = order;
  const now = yield* Clock.currentTimeMillis;
  const cancelled = { ...order, status: "cancelled" } as const;
  const duplicates = [];
  if (order.pay_by === "cash") {
    for (const parcel of parcels) {
      if (!isStranded(parcel) || parcel.decided !== null) continue;
      const remaining = yield* deliveredInstead(order, parcels, parcel, "cancelled");
      if (!remaining) continue;
      duplicates.push(...replacementStock(parcel, lines, remaining));
      lines = (yield* linesOf([id])).get(id) ?? [];
      parcels = (yield* parcelsOf([id])).get(id) ?? [];
    }
  }
  // Carrier intake closes the shipment. A separate refund approval credits paid goods.
  if (payments !== "carrier")
    yield* creditOrderBalance(order, now, { kind: "cancelled", payments });
  const ended = lines.map((line) => ({
    ...line,
    cancelled: line.cancelled + hereOf(line) + line.stranded,
  }));
  yield* carryOut([
    ...(yield* giveBack([...duplicates, ...piecesHere(lines), ...fitIn(parcels, lines)], {
      reason: "cancelled",
      order: id,
    })),
    sql`UPDATE shop_parcels SET decided = 'cancelled' WHERE order_id = ${id} AND decided IS NULL
      AND state IN ('back', 'lost')`,
    ...(yield* dropLines(lines)),
    sql`UPDATE shop_orders SET status = 'cancelled', cancelled_at = ${now}, pay_until = NULL,
      updated_at = ${now} WHERE id = ${id}`,
    ...countParcels(sql, id),
    ...(wasPaid
      ? yield* save("order.cancelled", { order: yield* presentOrder(cancelled, ended, parcels) })
      : []),
  ]);
});

/** What is still here of these lines, or came back with a parcel, is worth nothing any more. */
const dropLines = Effect.fnUntraced(function* (lines: readonly LineRow[]) {
  const { sql } = yield* Database;
  return lines.map((line) => {
    // A delivery whose parcel has left keeps its price.
    const here = poolHere(line);
    return sql<object>`UPDATE shop_order_lines SET ${sql.update(writeHere(drop(here, here.units).left))},
      cancelled = cancelled + ${line.kind === "item" ? here.units : 0} WHERE id = ${line.id}`;
  });
});
