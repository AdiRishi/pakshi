import { toCsv, type Cell } from "@repo/data";
import { addressLines, decimalsOf, describeThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import { sumRefunded } from "@repo/payments";
import * as Effect from "effect/Effect";

import { readOptions } from "../catalogue/options.ts";
import type { StaffInput } from "../contract/staff.ts";
import { findOrders, isPlaced, linesOf } from "../orders/rows.ts";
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

/** D1 adds them up, because a month can have more orders than fit into the memory. */
export const showSales = Effect.fn("shop.sales")(function* ({
  from,
  until,
}: StaffInput<"shop.sales">) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const sold = sql`paid_at >= ${from} AND paid_at < ${until} AND state <> 'cancelled'`;
  const [sums] = yield* sql<{ orders: number; total: number; delivery: number }>`
    SELECT count(*) AS orders, coalesce(sum(total), 0) AS total,
      coalesce(sum(delivery), 0) AS delivery FROM shop_orders WHERE ${sold}`;
  const refunded = yield* sumRefunded(sql`SELECT payment_id FROM shop_orders WHERE ${sold}`);
  // SQLite takes the title and the options from the row with the latest time, because a thing may
  // have had another name before. What is left is worth what `paidFor` says, in whole numbers.
  const things = yield* sql<{
    variant: string;
    title: string;
    options: string;
    quantity: number;
    total: number;
  }>`SELECT l.variant, l.title, l.options, max(o.paid_at),
      sum(l.quantity - l.returned) AS quantity,
      sum(l.total - (2 * l.total * l.returned + l.quantity) / (2 * l.quantity)) AS total
    FROM (SELECT id, paid_at FROM shop_orders WHERE ${sold}) o
      JOIN shop_order_lines l ON l.order_id = o.id
    GROUP BY l.variant HAVING sum(l.quantity - l.returned) > 0
    ORDER BY 5 DESC, 6 DESC LIMIT ${mostThings}`;
  return {
    orders: sums?.orders ?? 0,
    total: wireMoney(sums?.total ?? 0, currency),
    delivery: wireMoney(sums?.delivery ?? 0, currency),
    refunded: wireMoney(refunded, currency),
    things: things.map(({ variant, title, options, quantity, total }) => ({
      variant,
      title,
      options: readOptions(options),
      quantity,
      total: wireMoney(total, currency),
    })),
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
