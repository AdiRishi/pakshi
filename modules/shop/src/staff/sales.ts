import { toCsv, type Cell } from "@repo/data";
import { decimalsOf, wireMoney } from "@repo/definition";
import { Call, Database, staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../contract/staff.ts";
import { addressLines, describeThing } from "../orders/describe.ts";
import { findOrders, isPlaced, linesOf } from "../orders/rows.ts";
import { paidFor } from "../rules/totals.ts";
import { shopOfSite } from "../site.ts";
import { refundedOf, statusOf } from "./orders.ts";

/** They are all in memory at once. */
const mostRows = 10_000;

const heads = {
  en: [
    "Number",
    "Paid on",
    "Status",
    "Name",
    "Email",
    "Phone",
    "Address",
    "Delivery",
    "Things",
    "Code",
    "Price of the things",
    "Discount",
    "Price of the delivery",
    "Total",
    "Tax in the total",
    "Refunded",
    "Currency",
  ],
  fr: [
    "Numéro",
    "Payée le",
    "État",
    "Nom",
    "E-mail",
    "Téléphone",
    "Adresse",
    "Livraison",
    "Articles",
    "Code",
    "Prix des articles",
    "Réduction",
    "Prix de la livraison",
    "Total",
    "Taxe dans le total",
    "Remboursé",
    "Devise",
  ],
};
const states = {
  en: {
    paid: "To pack",
    ready: "Ready to collect",
    sent: "Sent",
    collected: "Collected",
    cancelled: "Cancelled",
  },
  fr: {
    paid: "À préparer",
    ready: "Prête",
    sent: "Envoyée",
    collected: "Retirée",
    cancelled: "Annulée",
  },
};

/** The orders that were paid in a time, the oldest first, with what is in them and what went back. */
const paidIn = Effect.fnUntraced(function* ({ from, until }: StaffInput<"shop.export_orders">) {
  const { sql } = yield* Database;
  const orders = yield* findOrders(sql`paid_at >= ${from} AND paid_at < ${until}
    ORDER BY paid_at, id LIMIT ${mostRows + 1}`);
  if (orders.length > mostRows)
    return yield* staffRefusal("too_many", {
      en: `There are more than ${mostRows.toLocaleString("en")} orders in this time. Choose a shorter one.`,
      fr: `Il y a plus de ${mostRows.toLocaleString("fr")} commandes dans cette période. Choisissez-en une plus courte.`,
    });
  const lines = yield* linesOf(orders.map(({ id }) => id));
  const refunded = yield* refundedOf(orders);
  return orders
    .filter(isPlaced)
    .map((order) => ({ order, lines: lines.get(order.id) ?? [], refunded: refunded(order) }));
});

const mostThings = 50;

export const showSales = Effect.fn("shop.sales")(function* (time: StaffInput<"shop.sales">) {
  const { currency } = yield* shopOfSite;
  const sold = (yield* paidIn(time)).filter(({ order }) => order.state !== "cancelled");
  const money = (amounts: readonly number[]) =>
    wireMoney(
      amounts.reduce((sum, one) => sum + one, 0),
      currency,
    );
  const byVariant = Map.groupBy(
    sold.flatMap(({ lines }) => lines),
    ({ variant }) => variant,
  );
  const things = [...byVariant.values()].flatMap((lines) => {
    // It may have had another name before.
    const latest = lines.at(-1);
    const quantity = lines.reduce((sum, line) => sum + line.quantity - line.returned, 0);
    if (!latest || quantity === 0) return [];
    const { title, options } = latest;
    const kept = lines.map((line) => paidFor(line, line.returned, line.quantity - line.returned));
    return [{ title, options, quantity, total: money(kept) }];
  });
  return {
    orders: sold.length,
    total: money(sold.map(({ order }) => order.total)),
    delivery: money(sold.map(({ order }) => order.delivery)),
    refunded: money(sold.map(({ refunded }) => refunded)),
    things: things
      .toSorted(
        (one, other) =>
          other.quantity - one.quantity || other.total.$money[0] - one.total.$money[0],
      )
      .slice(0, mostThings),
  };
});

export const exportOrders = Effect.fn("shop.exportOrders")(function* (
  time: StaffInput<"shop.export_orders">,
) {
  const { staff, release } = yield* Call;
  const language = staff?.language ?? "en";
  const day = new Intl.DateTimeFormat("en-CA", {
    dateStyle: "short",
    timeZone: release.definition.timeZone,
  });
  const rows = (yield* paidIn(time)).map(({ order, lines, refunded }): readonly Cell[] => {
    const amount = (minor: number) => minor / 10 ** decimalsOf(order.currency);
    const { name, address } = order;
    return [
      order.number ?? "",
      day.format(order.paid_at ?? 0),
      states[language][statusOf(order)],
      name ?? "",
      order.email ?? "",
      order.phone ?? "",
      address ? addressLines(address, language).join(", ") : "",
      order.delivery_name ?? "",
      lines.map(describeThing).join("; "),
      order.code ?? "",
      amount(order.subtotal),
      amount(order.discount),
      amount(order.delivery),
      amount(order.total),
      amount(order.tax ?? 0),
      amount(refunded),
      order.currency,
    ];
  });
  return {
    name: `orders-${day.format(time.from)}-to-${day.format(time.until - 1)}.csv`,
    csv: toCsv([heads[language], ...rows]),
  };
});
