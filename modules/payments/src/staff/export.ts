import { moneyOf, sumOf } from "@repo/definition/numbers/server";
import { dayOf } from "@repo/definition/time";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { type Cell, checkDownload, rowsOf, staffReader, toCsv } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import type { money } from "../contract/staff.ts";
import { testAccounts } from "../provider-tools/account.ts";
import { wayOf } from "../rules/by-hand.ts";
import { matchSettled, paymentIdentity } from "../rules/settled.ts";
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
  "fee",
  "received",
  "receivedCurrency",
  "payout",
  "paidOut",
] as const;

const row = (cells: Record<(typeof columns)[number], Cell>) =>
  columns.map((column) => cells[column]);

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
    refund: Text,
    refund_name: Text,
  }),
);
const Settled = Schema.Struct({
  provider: Schema.String,
  kind: Schema.Literals(["payment", "back", "other"]),
  id: Schema.String,
  account: Schema.String,
  reference: Text,
  payout_id: Schema.String,
  refund: Text,
  amount: Schema.Int,
  fee: Schema.Int,
  currency: Schema.String,
  title: Text,
  payout: Schema.String,
  paid_out_at: Schema.Int,
});
type Settled = typeof Settled.Type;
const readSettled = rowsOf(Settled);
/** What was in the payouts, each with the provider's name for its payout. */
const settled = `(SELECT s.provider, s.account, s.kind, s.id, s.payment AS reference, s.refund, s.amount, s.fee,
    s.currency, s.title, p.id AS payout_id, p.reference AS payout, p.paid_out_at, p.failed_at
  FROM payments_settled s JOIN payments_payouts p ON p.id = s.payout)`;

/**
 * Each payment on the day when the money arrived, and each refund on the day when it was decided. One
 * that a bank refused is there once it has gone back. A dispute that the owner wins has a second line
 * for the money that is theirs again.
 */
const readBooks = Effect.fnUntraced(function* (which: Statement<object>) {
  const { sql } = yield* Books;
  const lines = yield* readLines(sql`SELECT * FROM (
      SELECT a.paid_at AS at, 'payment' AS kind, a.amount, a.currency, p.title, p.buyer_name,
        p.buyer_email, a.provider, a.account, a.reference, p.id, NULL AS refund, NULL AS refund_name
      FROM payments_attempts a JOIN payments p ON p.id = a.payment_id
      WHERE a.state = 'paid' AND a.amount > 0
      UNION ALL
      SELECT r.counts_at, CASE WHEN r.kind = 'dispute' THEN 'dispute'
          WHEN r.cause ->> '_tag' = 'mistake' THEN 'mistake' ELSE 'refund' END,
        -r.amount, r.currency, p.title, p.buyer_name, p.buyer_email, a.provider, a.account,
        a.reference, p.id, r.id, r.name
      FROM payments_refunds r JOIN payments p ON p.id = r.source
        JOIN payments_attempts a ON a.id = r.attempt_id
      WHERE r.counts_at IS NOT NULL
      UNION ALL
      SELECT s.at, 'dispute', CASE s.note ->> 'decided' WHEN 'won' THEN r.amount ELSE -r.amount END,
        r.currency, p.title, p.buyer_name, p.buyer_email, a.provider, a.account, a.reference, p.id,
        r.id, r.name
      FROM payments_refunds r JOIN payments p ON p.id = r.source
        JOIN payments_attempts a ON a.id = r.attempt_id
        JOIN payments_story s ON s.payment_id = r.payment_id AND s.note ->> 'refund' = r.id
      WHERE r.kind = 'dispute' AND s.note ->> '_tag' = 'dispute_decided'
        AND 'won' IN (s.note ->> 'decided', s.note ->> 'before'))
    WHERE account NOT LIKE ${testAccounts} AND (${which}) ORDER BY at, id`);
  return lines.map((line) => ({
    ...line,
    refunds: [line.refund, line.refund_name].filter((name) => name !== null),
  }));
});

/** Everything of a time in the books and in the payouts, each beside what it belongs to. */
const compareWithBank = Effect.fnUntraced(function* (from: number, until: number) {
  const { sql } = yield* Books;
  const inTime = yield* readBooks(sql`at >= ${from} AND at < ${until}`);
  const paidOut = yield* readSettled(sql`SELECT * FROM ${sql.literal(settled)}
    WHERE paid_out_at >= ${from} AND paid_out_at < ${until} AND account NOT LIKE ${testAccounts}
    ORDER BY paid_out_at, payout, id`);
  // Two refunds of one payment can look the same, so each needs all that there is about its payment.
  const payments = [...inTime, ...paidOut]
    .filter((row) => row.reference !== null)
    .map(paymentIdentity);
  // SQLite needs the explicit null check to use the partial indexes on payment references.
  const inReport = sql`reference IS NOT NULL AND (provider, account, reference) IN (
    SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(${JSON.stringify(payments)}))`;
  const lines = yield* readBooks(inReport);
  const items = yield* readSettled(sql`SELECT * FROM ${sql.literal(settled)}
    WHERE ${inReport} ORDER BY paid_out_at, id`);
  return matchSettled(
    [...lines, ...inTime.filter(({ reference }) => reference === null)],
    [...items, ...paidOut.filter(({ reference }) => reference === null)],
  );
});
const readSentBack = rowsOf(
  Schema.Struct({
    provider: Schema.String,
    payout: Schema.String,
    currency: Schema.String,
    received: Schema.Int,
    paid_out_at: Schema.Int,
    failed_at: Schema.Int,
  }),
);
/**
 * The payouts that the bank sent back in this time, whenever they were paid out. A file that somebody
 * made before stays right, because this one takes the money off again.
 */
const sentBackIn = Effect.fnUntraced(function* (from: number, until: number) {
  const { sql } = yield* Books;
  return yield* readSentBack(sql`SELECT provider, payout, currency, sum(amount - fee) AS received,
      paid_out_at, failed_at
    FROM ${sql.literal(settled)}
    WHERE failed_at >= ${from} AND failed_at < ${until} AND account NOT LIKE ${testAccounts}
    GROUP BY provider, account, payout ORDER BY failed_at, payout`);
});
type Compared = Effect.Success<ReturnType<typeof compareWithBank>>;
type Line = Compared["lines"][number]["line"];

/**
 * The file of a time for the bookkeeper. By the day of the sale, it has the books, and beside each line
 * what the bank account got for it. By the day of the payout, it has whole payouts, each with its sum, so
 * that they are easy to find on the bank statement. What the provider paid out and the books don't have
 * is in both, like the payouts that the bank sent back.
 */
export const exportPayments = Effect.fnUntraced(function* ({
  from,
  until,
  by,
}: InputOf<typeof money, "export">) {
  const timeZone = yield* siteTimeZone;
  const say = forStaff.in(yield* staffReader);
  const day = (time: number) => dayOf(time, timeZone);
  const isIn = (time: number) => time >= from && time < until;
  const { lines, others } = yield* compareWithBank(from, until);
  const sentBack = yield* sentBackIn(from, until);

  const paidWith = (line: Line) => {
    const way = wayOf(line);
    return way ? say(`way.${way}`) : line.provider;
  };
  const bank = (item: Settled | null) =>
    item
      ? {
          fee: wireMoney(item.fee, item.currency),
          received: moneyOf(item.amount, item.currency).minus(moneyOf(item.fee, item.currency))
            .wire,
          receivedCurrency: item.currency,
          payout: item.payout,
          paidOut: day(item.paid_out_at),
        }
      : { fee: "", received: "", receivedCurrency: "", payout: "", paidOut: "" };
  const ofBooks = ({ line, item }: Compared["lines"][number]) =>
    row({
      date: day(line.at),
      kind: say(`kind.${line.kind}`),
      amount: wireMoney(line.amount, line.currency),
      currency: line.currency,
      title: line.title,
      name: line.buyer_name ?? "",
      email: line.buyer_email ?? "",
      provider: paidWith(line),
      reference: line.reference ?? "",
      id: line.id,
      ...bank(item),
    });
  const ofBank = (item: Settled) =>
    row({
      date: day(item.paid_out_at),
      kind: say("kind.other"),
      amount: wireMoney(item.amount, item.currency),
      currency: item.currency,
      title: say("export.notInBooks", {
        what: item.title ?? item.refund ?? item.reference ?? item.id,
      }),
      name: "",
      email: "",
      provider: item.provider,
      reference: item.reference ?? "",
      id: "",
      ...bank(item),
    });
  const ofSentBack = (payout: (typeof sentBack)[number]) =>
    row({
      date: day(payout.failed_at),
      kind: say("kind.payoutBack"),
      amount: "",
      currency: "",
      title: say("export.sentBack"),
      name: "",
      email: "",
      provider: payout.provider,
      reference: "",
      id: "",
      fee: "",
      received: wireMoney(-payout.received, payout.currency),
      receivedCurrency: payout.currency,
      payout: payout.payout,
      paidOut: day(payout.paid_out_at),
    });
  const unknown = others.filter((item) => isIn(item.paid_out_at));

  const byPayout = () => {
    const all = [
      ...lines.flatMap((both) =>
        both.item && isIn(both.item.paid_out_at) ? [{ item: both.item, cells: ofBooks(both) }] : [],
      ),
      ...unknown.map((item) => ({ item, cells: ofBank(item) })),
    ].toSorted((one, other) => one.item.paid_out_at - other.item.paid_out_at);
    const payouts = Map.groupBy(all, ({ item }) => JSON.stringify([item.payout_id, item.currency]));
    return [...payouts.values()].flatMap((parts) => {
      const [first] = parts;
      if (!first) return [];
      const amount = sumOf(parts.map(({ item }) => item.amount));
      const fee = sumOf(parts.map(({ item }) => item.fee));
      const { provider, paid_out_at: at } = first.item;
      return [
        ...parts.map(({ cells }) => cells),
        row({
          date: day(at),
          kind: say("kind.payout"),
          amount: "",
          currency: "",
          title: say("export.sum"),
          name: "",
          email: "",
          provider,
          reference: "",
          id: "",
          ...bank({ ...first.item, amount, fee }),
        }),
      ];
    });
  };
  const rows = [
    ...(by === "payout"
      ? byPayout()
      : [...lines.filter(({ line }) => isIn(line.at)).map(ofBooks), ...unknown.map(ofBank)]),
    ...sentBack.map(ofSentBack),
  ];
  yield* checkDownload(rows.length);
  return {
    name: `${by === "payout" ? "payouts" : "payments"}-${day(from)}-to-${day(until - 1)}.csv`,
    csv: toCsv([columns.map((column) => say(`export.${column}`)), ...rows]),
  };
});
