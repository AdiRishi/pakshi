import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { type Cell, rowsOf, staffReader, toCsv, checkDownload } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import type { money } from "../contract/staff.ts";
import { testAccounts } from "../provider-tools/account.ts";
import { wayOf } from "../rules/by-hand.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";

const columns = [
  "date",
  "kind",
  "amount",
  "currency",
  "title",
  "name",
  "email",
  "provider",
  "reference",
  "id",
] as const;

const Text = Schema.NullOr(Schema.String);
const readLines = rowsOf(
  Schema.Struct({
    at: Schema.Int,
    kind: Schema.Literals(["payment", "refund", "dispute", "mistake"]),
    amount: Schema.Int,
    currency: Schema.String,
    title: Schema.String,
    buyer_name: Text,
    buyer_email: Text,
    provider: Schema.String,
    account: Schema.String,
    reference: Text,
    id: Schema.String,
  }),
);

/**
 * Each payment on the day when the money arrived, and each refund on the day when it was decided. One
 * that a bank refused is there once it has gone back. A dispute that the owner wins has a second line
 * for the money that is theirs again.
 */
export const exportPayments = Effect.fnUntraced(function* ({
  from,
  until,
}: InputOf<typeof money, "export">) {
  const { sql } = yield* Books;
  const timeZone = yield* siteTimeZone;
  const lines = yield* readLines(sql`SELECT * FROM (
      SELECT a.paid_at AS at, 'payment' AS kind, a.amount, a.currency, p.title, p.buyer_name,
        p.buyer_email, a.provider, a.account, a.reference, p.id
      FROM payments_attempts a JOIN payments p ON p.id = a.payment_id
      WHERE a.state = 'paid' AND a.paid_at >= ${from} AND a.paid_at < ${until}
        AND a.amount > 0 AND a.account NOT LIKE ${testAccounts}
      UNION ALL
      SELECT r.counts_at, CASE WHEN r.kind = 'dispute' THEN 'dispute'
          WHEN r.cause ->> '_tag' = 'mistake' THEN 'mistake' ELSE 'refund' END,
        -r.amount, r.currency, p.title, p.buyer_name, p.buyer_email, a.provider, a.account, a.reference, p.id
      FROM payments_refunds r JOIN payments p ON p.id = r.source
        JOIN payments_attempts a ON a.id = r.attempt_id
      WHERE r.counts_at >= ${from} AND r.counts_at < ${until}
        AND a.account NOT LIKE ${testAccounts}
      UNION ALL
      SELECT s.at, 'dispute', CASE s.note ->> 'decided' WHEN 'won' THEN r.amount ELSE -r.amount END,
        r.currency, p.title, p.buyer_name, p.buyer_email, a.provider, a.account, a.reference, p.id
      FROM payments_refunds r JOIN payments p ON p.id = r.source
        JOIN payments_attempts a ON a.id = r.attempt_id
        JOIN payments_story s ON s.payment_id = r.payment_id AND s.note ->> 'refund' = r.id
      WHERE r.kind = 'dispute' AND s.note ->> '_tag' = 'dispute_decided'
        AND 'won' IN (s.note ->> 'decided', s.note ->> 'before')
        AND s.at >= ${from} AND s.at < ${until} AND a.account NOT LIKE ${testAccounts})
    ORDER BY at, id`);
  yield* checkDownload(lines.length);
  const say = forStaff.in(yield* staffReader);
  const day = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone });
  const paidWith = (line: { readonly provider: string; readonly account: string }) => {
    const way = wayOf(line);
    return way ? say(`way.${way}`) : line.provider;
  };
  const rows = lines.map((line): readonly Cell[] => [
    day.format(line.at),
    say(`kind.${line.kind}`),
    wireMoney(line.amount, line.currency),
    line.currency,
    line.title,
    line.buyer_name ?? "",
    line.buyer_email ?? "",
    paidWith(line),
    line.reference ?? "",
    line.id,
  ]);
  return {
    name: `payments-${day.format(from)}-to-${day.format(until - 1)}.csv`,
    csv: toCsv([columns.map((column) => say(`export.${column}`)), ...rows]),
  };
});
