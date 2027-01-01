import { moneyOf, sumOfMoney } from "@repo/definition/numbers/server";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { inSteps, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import { aboutPayout } from "../books/story.ts";
import type { money, PayoutLine } from "../contract/staff.ts";
import { testAccounts } from "../provider-tools/account.ts";
import { providerTitle } from "../providers.ts";
import { forStaff } from "../texts/staff/index.ts";
import { alertsAbout } from "./alerts.ts";
import { staffName } from "./lines.ts";
import { missing } from "./payments.ts";

const Text = Schema.NullOr(Schema.String);
const Maybe = Schema.NullOr(Schema.Int);
const Row = Schema.Struct({
  id: Schema.String,
  reference: Schema.String,
  provider: Schema.String,
  account: Schema.String,
  currency: Schema.String,
  at: Schema.Int,
  failedAt: Maybe,
  checked: Schema.NullOr(Schema.Literals(["arrived", "missing"])),
  checkedBy: Text,
  checkedAt: Maybe,
  received: Schema.Int,
  fees: Schema.Int,
  payments: Schema.Int,
  count: Schema.Int,
});
const readRows = rowsOf(Row);

/** What the provider says about a payout counts more than what staff saw before. */
export const payoutState = ({
  failedAt,
  checked,
}: Pick<typeof Row.Type, "failedAt" | "checked">): PayoutLine["state"] =>
  failedAt === null ? (checked ?? "reported") : "failed";

/** Each payout with its sums. What was in one is in the currency of the bank account. */
const readPayouts = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Books;
  const rows = yield* readRows(sql`SELECT p.id, p.reference, p.provider, p.account, s.currency,
      p.paid_out_at AS at, p.failed_at AS failedAt, p.checked, p.checked_by AS checkedBy,
      p.checked_at AS checkedAt, sum(s.amount - s.fee) AS received, sum(s.fee) AS fees,
      sum(s.kind = 'payment') AS payments, count(*) AS count
    FROM payments_payouts p JOIN payments_settled s ON s.payout = p.id
    WHERE ${where} GROUP BY p.id ORDER BY at DESC, p.id`);
  const names = [...new Set(rows.map(({ provider }) => provider))];
  const titles = new Map(
    yield* Effect.forEach(names, (name) =>
      Effect.map(providerTitle(name), (title) => [name, title] as const),
    ),
  );
  return rows.map((row) => ({
    ...row,
    title: titles.get(row.provider) ?? row.provider,
    state: payoutState(row),
  }));
});
type Payout = Effect.Success<ReturnType<typeof readPayouts>>[number];

const lineOf = (one: Payout): PayoutLine => ({
  id: one.id,
  reference: one.reference,
  provider: one.title,
  at: one.at,
  failedAt: one.failedAt,
  state: one.state,
  received: wireMoney(one.received, one.currency),
  fees: wireMoney(one.fees, one.currency),
  payments: one.payments,
});

const mostShown = 100;
const sum = (currency: string, some: readonly Payout[], which: "received" | "fees") =>
  sumOfMoney(
    currency,
    some.map((one) => moneyOf(one[which], one.currency)),
  ).wire;

/** The payouts of a time, which a company makes at most a few times a day. */
export const showPayouts = Effect.fnUntraced(function* ({
  steps,
  until,
}: InputOf<typeof money, "payouts">) {
  const { sql } = yield* Books;
  const [from = until] = steps;
  const payouts = yield* readPayouts(sql`p.paid_out_at >= ${from} AND p.paid_out_at < ${until}
    AND p.account NOT LIKE ${testAccounts}`);
  return [...Map.groupBy(payouts, ({ currency }) => currency)].map(([currency, some]) => {
    const { there = [], gone = [] } = Object.groupBy(some, ({ state }) =>
      state === "missing" || state === "failed" ? "gone" : "there",
    );
    return {
      currency,
      received: sum(currency, there, "received"),
      fees: sum(currency, some, "fees"),
      missing: sum(currency, gone, "received"),
      count: some.length,
      unchecked: some.filter(({ state }) => state === "reported").length,
      overTime: inSteps(steps, there).map((ofStep) => sum(currency, ofStep, "received")),
      latest: some.slice(0, mostShown).map(lineOf),
    };
  });
});

const mostItems = 200;
const readItems = rowsOf(
  Schema.Struct({
    id: Schema.String,
    kind: Schema.Literals(["payment", "back", "other"]),
    title: Text,
    payment: Text,
    name: Text,
    email: Text,
    amount: Schema.Int,
    fee: Schema.Int,
  }),
);

export const showPayout = Effect.fnUntraced(function* ({ id }: InputOf<typeof money, "payout">) {
  const { sql } = yield* Books;
  const [payout] = yield* readPayouts(sql`p.id = ${id}`);
  if (!payout) return yield* missing();
  const { currency, checkedBy, checkedAt, count } = payout;
  const items = yield* readItems(sql`SELECT s.id, s.kind,
      coalesce(p.title, s.title, s.refund, s.payment) AS title, p.id AS payment,
      p.buyer_name AS name, p.buyer_email AS email, s.amount, s.fee
    FROM payments_settled s
      LEFT JOIN payments_attempts a ON a.reference = s.payment AND a.provider = s.provider
        AND a.account = s.account AND a.state = 'paid'
      LEFT JOIN payments p ON p.id = a.payment_id
    WHERE s.payout = ${id} ORDER BY s.kind = 'payment' DESC, s.amount DESC, s.id
    LIMIT ${mostItems}`);
  return {
    ...lineOf(payout),
    checkedBy,
    checkedAt,
    count,
    items: items.map(({ name, email, amount, fee, ...item }) => ({
      ...item,
      buyer: item.payment === null ? null : { name, email },
      amount: wireMoney(amount, currency),
      fee: wireMoney(fee, currency),
    })),
    alerts: yield* alertsAbout(sql`a.about = ${aboutPayout(id)}`),
  };
});

/** Staff compare it with the bank statement, which no provider can see. */
export const checkPayout = Effect.fnUntraced(function* ({
  payout: id,
  found,
}: InputOf<typeof money, "check_payout">) {
  const { sql, alertStaff, solved } = yield* Books;
  const [payout] = yield* readPayouts(sql`p.id = ${id}`);
  if (!payout) return yield* missing();
  const { state, title: provider, reference, at: since, received, currency } = payout;
  if (state === "failed")
    return yield* staffRefusal("condition", forStaff.said("payout.failed", { provider }));
  const checked = found ? "arrived" : "missing";
  if (state === checked) return;
  const staff = yield* staffName;
  yield* sql`UPDATE payments_payouts SET checked = ${checked}, checked_by = ${staff},
    checked_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`;
  if (found) return yield* solved(aboutPayout(id));
  const amount = { minorUnits: received, currency };
  yield* alertStaff(
    aboutPayout(id),
    {},
    { _tag: "payout_missing", payout: id, reference, provider, amount, since, staff },
  );
});
