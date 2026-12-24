import type { Payments } from "@pakshi/payment-service";
import { decodeQuery, exportRows, inMainUnit } from "@pakshi/runtime";
import { OrderList } from "@repo/orders-contract";
import { ExportView } from "@repo/studio-contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Records, SavedOrder } from "./records.js";
import { matching } from "./staff.js";

/** The list's own search and filter. */
const Query = Schema.Struct({
  q: OrderList.fields.q,
  status: OrderList.fields.status,
  ...ExportView.fields,
});
export const decodeOrderExport = decodeQuery(Query);

const amount = (en: string, fr: string) => ({ type: "number", label: { en, fr } }) as const;
const text = (en: string, fr: string) => ({ type: "text", label: { en, fr } }) as const;

/** Goods and delivery are what the buyer owed for them. Less the gift credit, they are what was paid. */
const fields = {
  number: { type: "integer", label: { en: "Order", fr: "Commande" } },
  placedAt: { type: "datetime", label: { en: "Date", fr: "Date" } },
  status: text("Status", "État"),
  name: text("Customer", "Client"),
  email: text("Email", "E-mail"),
  country: text("Country", "Pays"),
  items: text("Items", "Articles"),
  goods: amount("Goods, with tax", "Articles, taxes comprises"),
  delivery: amount("Delivery, with tax", "Livraison, taxes comprises"),
  tax: amount("Tax included", "Taxes incluses"),
  giftCard: amount("Gift credit used", "Carte cadeau utilisée"),
  paid: amount("Paid", "Payé"),
  refunded: amount("Refunded", "Remboursé"),
  currency: text("Currency", "Devise"),
  provider: text("Payment provider", "Prestataire de paiement"),
  reference: text("Provider's reference", "Référence du prestataire"),
  checkout: text("Payment ID in Studio", "ID du paiement dans Studio"),
} as const;

function itemsIn({ terms }: SavedOrder) {
  return terms.lines
    .map(({ quantity, title, variantTitle, sku }) => {
      const name = variantTitle && variantTitle !== title ? `${title}, ${variantTitle}` : title;
      return `${quantity} × ${name}${sku ? ` (${sku})` : ""}`;
    })
    .join("; ");
}

/** The list of orders as a file, with what Payments knows about each. */
export const exportOrders = Effect.fnUntraced(function* (
  { page }: Records,
  payments: Payments["Service"],
  { language, timeZone, ...query }: typeof Query.Type,
) {
  const list = Effect.fnUntraced(function* (part: { limit: number; cursor?: string }) {
    const { items, nextCursor } = yield* page(matching(query), part);
    const sales = yield* payments.sales(items.map(({ checkoutId }) => checkoutId));
    return {
      nextCursor,
      items: items.map((order) => {
        const { orderId, checkoutId, currency, contact, terms } = order;
        const money = (value: number) => inMainUnit(value, currency);
        const { delivery, lines, shipping, shippingTax, taxMode, tax, giftCard } = terms;
        const account = sales.get(checkoutId)?.account;
        return {
          id: orderId,
          number: order.number,
          placedAt: new Date(order.createdAt).toISOString(),
          status: order.status,
          name: contact.name,
          email: contact.email,
          country: delivery.kind === "shipping" ? delivery.address.country : null,
          items: itemsIn(order),
          goods: money(lines.reduce((sum, { total }) => sum + total, 0)),
          delivery: money(shipping + (taxMode === "exclusive" ? shippingTax : 0)),
          tax: money(tax),
          giftCard: money(giftCard),
          paid: money(order.amount),
          refunded: money(order.refunded),
          currency,
          provider: account?.provider ?? null,
          reference: account ? order.paymentId : null,
          checkout: checkoutId,
        };
      }),
    };
  });
  return yield* exportRows({ name: "orders", fields, list }, { language, timeZone });
});
