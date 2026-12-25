import { toCsv, type Cell } from "@repo/data";
import { decimalsOf } from "@repo/definition";
import { Call, Database, staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { nameOfThing } from "../checkout/pay.ts";
import type { StaffInput } from "../contract/staff.ts";
import { findOrders, isPlaced, linesOf } from "../orders/rows.ts";
import { addressLines } from "../orders/tell-buyer.ts";
import { refundedOf } from "./orders.ts";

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
  en: { paid: "To send", sent: "Sent", collected: "Collected", cancelled: "Cancelled" },
  fr: { paid: "À envoyer", sent: "Envoyée", collected: "Retirée", cancelled: "Annulée" },
};

export const exportOrders = Effect.fn("shop.exportOrders")(function* ({
  from,
  until,
}: StaffInput<"shop.export_orders">) {
  const { sql } = yield* Database;
  const { staff, release } = yield* Call;
  const language = staff?.language ?? "en";
  const orders = yield* findOrders(sql`paid_at >= ${from} AND paid_at < ${until}
    ORDER BY paid_at, id LIMIT ${mostRows + 1}`);
  if (orders.length > mostRows)
    return yield* staffRefusal("too_many", {
      en: `A file can have ${mostRows.toLocaleString("en")} orders. Choose a shorter time.`,
      fr: `Un fichier peut avoir ${mostRows.toLocaleString("fr")} commandes. Choisissez une période plus courte.`,
    });
  const lines = yield* linesOf(orders.map(({ id }) => id));
  const refunded = yield* refundedOf(orders);
  const day = new Intl.DateTimeFormat("en-CA", {
    dateStyle: "short",
    timeZone: release.definition.timeZone,
  });
  const rows = orders.filter(isPlaced).map((order): readonly Cell[] => {
    const amount = (minor: number) => minor / 10 ** decimalsOf(order.currency);
    const { name, address } = order;
    return [
      order.number ?? "",
      day.format(order.paid_at ?? 0),
      states[language][order.state],
      name ?? "",
      order.email ?? "",
      order.phone ?? "",
      address
        ? addressLines(name ?? "", address, language)
            .slice(1)
            .filter(Boolean)
            .join(", ")
        : "",
      order.delivery_name ?? "",
      (lines.get(order.id) ?? []).map(nameOfThing).join("; "),
      order.code ?? "",
      amount(order.subtotal),
      amount(order.discount),
      amount(order.delivery),
      amount(order.total),
      amount(order.tax ?? 0),
      amount(refunded(order)),
      order.currency,
    ];
  });
  return {
    name: `orders-${day.format(from)}-to-${day.format(until - 1)}.csv`,
    csv: toCsv([heads[language], ...rows]),
  };
});
