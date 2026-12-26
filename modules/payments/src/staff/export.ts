import { toCsv, type Cell } from "@repo/data";
import { wireMoney } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { StaffInput } from "../contract/staff.ts";
import { testAccounts } from "../provider-tools/account.ts";
import { siteTimeZone } from "../site.ts";
import { theirLanguage } from "./lines.ts";

const words = {
  en: {
    heads: [
      "Date",
      "Kind",
      "Amount",
      "Currency",
      "Title",
      "Name",
      "Email",
      "Provider",
      "Provider's reference",
      "Payment",
    ],
    payment: "payment",
    refund: "refund",
    dispute: "dispute",
  },
  fr: {
    heads: [
      "Date",
      "Type",
      "Montant",
      "Devise",
      "Titre",
      "Nom",
      "E-mail",
      "Prestataire",
      "Référence du prestataire",
      "Paiement",
    ],
    payment: "paiement",
    refund: "remboursement",
    dispute: "litige",
  },
};

interface Line {
  readonly at: number;
  readonly kind: "payment" | "refund" | "dispute";
  readonly amount: number;
  readonly currency: string;
  readonly title: string;
  readonly buyer_name: string | null;
  readonly buyer_email: string | null;
  readonly provider: string | null;
  readonly reference: string | null;
  readonly id: string;
}

/**
 * Each payment on the day when the money arrived, and each refund on the day when it was decided. One
 * that a bank refused is there once it has gone back. A dispute that the owner wins has a second line
 * for the money that is theirs again.
 */
export const exportPayments = Effect.fnUntraced(function* ({
  from,
  until,
}: StaffInput<"money.export">) {
  const { sql } = yield* Books;
  const timeZone = yield* siteTimeZone;
  const lines = yield* sql<Line>`SELECT * FROM (
      SELECT a.paid_at AS at, 'payment' AS kind, a.amount, a.currency, p.title, p.buyer_name,
        p.buyer_email, a.provider, a.reference, p.id
      FROM payments_attempts a JOIN payments p ON p.id = a.payment_id
      WHERE a.state = 'paid' AND a.paid_at >= ${from} AND a.paid_at < ${until}
        AND a.amount > 0 AND a.account NOT LIKE ${testAccounts}
      UNION ALL
      SELECT r.counts_at, CASE r.kind WHEN 'dispute' THEN 'dispute' ELSE 'refund' END,
        -r.amount, r.currency, p.title, p.buyer_name, p.buyer_email, a.provider, a.reference, p.id
      FROM payments_refunds r JOIN payments p ON p.id = r.source
        JOIN payments_attempts a ON a.id = r.attempt_id
      WHERE r.counts_at >= ${from} AND r.counts_at < ${until}
        AND a.account NOT LIKE ${testAccounts}
      UNION ALL
      SELECT s.at, 'dispute', CASE s.note ->> 'decided' WHEN 'won' THEN r.amount ELSE -r.amount END,
        r.currency, p.title, p.buyer_name, p.buyer_email, a.provider, a.reference, p.id
      FROM payments_refunds r JOIN payments p ON p.id = r.source
        JOIN payments_attempts a ON a.id = r.attempt_id
        JOIN payments_story s ON s.payment_id = r.payment_id AND s.note ->> 'refund' = r.id
      WHERE r.kind = 'dispute' AND s.note ->> '_tag' = 'dispute_decided'
        AND 'won' IN (s.note ->> 'decided', s.note ->> 'before')
        AND s.at >= ${from} AND s.at < ${until} AND a.account NOT LIKE ${testAccounts})
    ORDER BY at, id`;
  const say = words[yield* theirLanguage];
  const day = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone });
  const rows = lines.map((line): readonly Cell[] => [
    day.format(line.at),
    say[line.kind],
    wireMoney(line.amount, line.currency),
    line.currency,
    line.title,
    line.buyer_name ?? "",
    line.buyer_email ?? "",
    line.provider ?? "",
    line.reference ?? "",
    line.id,
  ]);
  return {
    name: `payments-${day.format(from)}-to-${day.format(until - 1)}.csv`,
    csv: toCsv([say.heads, ...rows]),
  };
});
