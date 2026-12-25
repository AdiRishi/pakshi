import { decimalsOf } from "@repo/definition";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { StaffInput } from "../contract/staff.ts";
import { siteTimeZone } from "../site.ts";

const heads = [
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
];

/** A spreadsheet runs a cell that starts with one of these, so a name could do something there. */
const cell = (value: string | null) => {
  const text = value ?? "";
  const safe = /^[=+\-@\t\r]/u.test(text) && !/^-?\d+(?:\.\d+)?$/u.test(text) ? `'${text}` : text;
  return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const plainAmount = (minor: number, currency: string) => {
  const decimals = decimalsOf(currency);
  return (minor / 10 ** decimals).toFixed(decimals);
};

interface Line {
  readonly at: number;
  readonly kind: string;
  readonly amount: number;
  readonly currency: string;
  readonly title: string;
  readonly buyer_name: string | null;
  readonly buyer_email: string | null;
  readonly provider: string | null;
  readonly reference: string | null;
  readonly id: string;
}

/** Each payment on the day when the money arrived, and each refund on the day when it was decided. */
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
      WHERE a.state = 'paid' AND a.amount > 0 AND a.account NOT LIKE 'test:%'
      UNION ALL
      SELECT r.created_at, CASE r.kind WHEN 'dispute' THEN 'dispute' ELSE 'refund' END,
        -r.amount, r.currency, p.title, p.buyer_name, p.buyer_email, a.provider, a.reference, p.id
      FROM payments_refunds r JOIN payments p ON p.id = r.source
        JOIN payments_attempts a ON a.id = r.attempt_id
      WHERE a.account NOT LIKE 'test:%')
    WHERE at >= ${from} AND at < ${until} ORDER BY at, id`;
  const day = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone });
  const rows = lines.map((line) => [
    day.format(line.at),
    line.kind,
    plainAmount(line.amount, line.currency),
    line.currency,
    line.title,
    line.buyer_name,
    line.buyer_email,
    line.provider,
    line.reference,
    line.id,
  ]);
  const csv = [heads, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
  // Excel reads the letters of other languages only with this mark in front.
  return {
    name: `payments-${day.format(from)}-to-${day.format(until - 1)}.csv`,
    csv: `\uFEFF${csv}\r\n`,
  };
});
