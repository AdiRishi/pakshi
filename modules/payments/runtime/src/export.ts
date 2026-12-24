import { decodeQuery, exportRows, inMainUnit } from "@pakshi/runtime";
import { PaymentList } from "@repo/payments-contract";
import { ExportView } from "@repo/studio-contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isPaid } from "./checkouts.js";
import { byHand } from "./refunds.js";
import type { Row } from "./staff.js";

/** The list's own search and filter. */
const Query = Schema.Struct({
  q: PaymentList.fields.q,
  status: PaymentList.fields.status,
  ...ExportView.fields,
});
export const decodePaymentExport = decodeQuery(Query);

const amount = (en: string, fr: string) => ({ type: "number", label: { en, fr } }) as const;
const text = (en: string, fr: string) => ({ type: "text", label: { en, fr } }) as const;

const fields = {
  at: { type: "datetime", label: { en: "Date", fr: "Date" } },
  kind: text("Kind", "Type"),
  amount: amount("Amount", "Montant"),
  currency: text("Currency", "Devise"),
  tax: amount("Tax in the sale", "Taxes de la vente"),
  title: text("Sale", "Vente"),
  name: text("Customer", "Client"),
  email: text("Email", "E-mail"),
  provider: text("Payment provider", "Prestataire de paiement"),
  merchant: text("Provider account", "Compte du prestataire"),
  reference: text("Provider's reference", "Référence du prestataire"),
  checkout: text("Payment ID in Studio", "ID du paiement dans Studio"),
} as const;

const iso = (time: number) => new Date(time).toISOString();

/**
 * One row for the payment, and one for each time that a refund or a lost dispute counted. If the
 * bank sends that back later, a new row says so with its own date. A bookkeeper may have closed the
 * quarter, so no row ever changes its date or goes away.
 */
function movements({ checkout, refunds }: Row) {
  if (!isPaid(checkout)) return [];
  const { checkoutId, paidAt, paymentId, provider, merchant, terms } = checkout;
  const { amount: due, currency, tax, contact, lines } = terms.quote;
  const money = (value: number) => inMainUnit(value, currency);
  const sale = {
    currency,
    title: lines[0].title,
    name: contact.name,
    email: contact.email,
    ...(due > 0 && { provider, merchant }),
    checkout: checkoutId,
  };
  return [
    {
      ...sale,
      id: checkoutId,
      at: iso(paidAt),
      kind: "payment",
      amount: money(due),
      tax: money(tax),
      reference: due > 0 ? paymentId : null,
    },
    ...refunds.flatMap(({ reference, refundId, kind, amount, countedAt, undoneAt }) => {
      if (countedAt === null) return [];
      const known = amount > 0 && refundId !== byHand(reference);
      const row = { ...sale, reference: known ? refundId : null };
      const returned = kind === "refund" ? "refund returned" : "dispute won";
      return [
        { ...row, id: reference, at: iso(countedAt), kind, amount: 0 - money(amount) },
        ...(undoneAt === null
          ? []
          : [
              {
                ...row,
                id: `${reference}:returned`,
                at: iso(undoneAt),
                kind: returned,
                amount: money(amount),
              },
            ]),
      ];
    }),
  ];
}

interface Paid {
  readonly items: readonly Row[];
  readonly nextCursor: string | null;
}

/** The money that moved for the payments that this search and filter find. */
export const exportPayments = (
  paid: (query: PaymentList) => Effect.Effect<Paid, Error>,
  { language, timeZone, ...query }: typeof Query.Type,
) =>
  exportRows(
    {
      name: "payments",
      fields,
      list: (part) =>
        Effect.map(paid({ ...query, ...part }), ({ items, nextCursor }) => ({
          items: items.flatMap(movements),
          nextCursor,
        })),
    },
    { language, timeZone },
  );
