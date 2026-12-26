import { moneyText } from "@repo/definition/values";
import type { EmailPart } from "@repo/definition/wire";
import { Call, defineEmail, Site } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Line } from "../books/rows.ts";
import type { Amount } from "../provider/index.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";

/** What was sold, and for how much. */
interface Sale {
  readonly title: string;
  readonly amount: Amount;
}
/** A day in the time zone of the business. */
interface Day {
  readonly day: number;
  readonly timeZone: string;
}

const labels = { title: forStaff.said("value.title") };
const amountLabel = { amount: forStaff.said("value.amount") };

const reading = ({ locale }: { readonly locale: string }) => ({
  money: ({ minorUnits, currency }: Amount) => moneyText(minorUnits, currency, locale),
});

const links = (label: string, url: string | null): readonly EmailPart[] =>
  url === null ? [] : [{ link: { label, url } }];

const monthly = 30 * 86_400_000;

/** A sale as this site could have one, for the examples. */
const example = Effect.gen(function* () {
  const { payments, timeZone } = (yield* Call).release.definition;
  const [currency = "EUR"] = Object.keys(payments?.currencies ?? {});
  const now = yield* Clock.currentTimeMillis;
  const link = (yield* Site).address;
  return {
    title: "Singing for beginners",
    amount: { minorUnits: 180_000, currency },
    today: { day: now, timeZone },
    nextMonth: { day: now + monthly, timeZone },
    link,
  };
});

/** Whether the next payment is charged by itself, and when. */
interface Renewal {
  readonly amount: Amount;
  readonly every: "month" | "year";
  readonly on: Day;
  readonly isAutomatic: boolean;
}

export const paidEmail = defineEmail({
  id: "payments.paid",
  title: forStaff.said("email.paid"),
  when: forStaff.said("email.paidWhen"),
  says: forVisitors,
  texts: { subject: "mail.receipt", heading: "mail.receiptHeading", opening: "mail.paid" },
  labels: { ...labels, ...amountLabel, day: forStaff.said("value.paidOn") },
  write: (
    sale: Sale & {
      readonly on: Day;
      /** What it is made of. Empty if the title says everything. */
      readonly lines: readonly Line[];
      /** What the time was worth that the buyer hadn't used. */
      readonly credit: Amount | null;
      readonly tax: {
        readonly name: string;
        readonly percent: number;
        readonly number: string;
      } | null;
      readonly renewal: Renewal | null;
      readonly manage: string | null;
      /** What the shop says of an order, such as where it goes. */
      readonly about: readonly EmailPart[];
    },
    reader,
  ) => {
    const { title, amount, on, lines, credit, tax, renewal, manage, about } = sale;
    const say = forVisitors.in(reader);
    const { money } = reading(reader);
    const { currency } = amount;
    const parts = lines.length ? lines : [{ title, minorUnits: amount.minorUnits }];
    return {
      values: { title, amount, day: on },
      parts: [
        {
          table: parts.map(
            (line) => [line.title, money({ minorUnits: line.minorUnits, currency })] as const,
          ),
          total: [say("mail.total"), money(amount)],
        },
        ...(credit ? [{ small: say("mail.credit", { amount: credit }) }] : []),
        ...(tax
          ? [
              {
                small: say("mail.tax", { percent: tax.percent, tax: tax.name, number: tax.number }),
              },
            ]
          : []),
        ...about,
        ...(renewal ? [{ text: renews(renewal, say) }] : []),
        ...links(say("mail.manage"), manage),
      ],
    };
  },
  example: Effect.map(example, ({ title, amount, today, nextMonth, link }) => ({
    title,
    amount,
    on: today,
    lines: [],
    credit: null,
    tax: null,
    renewal: { amount, every: "month" as const, on: nextMonth, isAutomatic: true },
    manage: link,
    about: [],
  })),
});

const renews = (
  { amount, every, on, isAutomatic }: Renewal,
  say: ReturnType<typeof forVisitors.in>,
) =>
  isAutomatic
    ? say("mail.renews", { amount, every: forVisitors.said(every), day: on })
    : say("mail.renewsByLink", { amount, day: on });

export const freeEmail = defineEmail({
  id: "payments.free",
  title: forStaff.said("email.free"),
  when: forStaff.said("email.freeWhen"),
  says: forVisitors,
  texts: { subject: "mail.receipt", heading: "mail.freeHeading", opening: "mail.nothing" },
  labels,
  write: (
    sale: Pick<Sale, "title"> & {
      readonly renewal: Renewal | null;
      readonly manage: string | null;
    },
    reader,
  ) => {
    const { title, renewal, manage } = sale;
    const say = forVisitors.in(reader);
    return {
      values: { title },
      parts: [
        ...(renewal ? [{ text: renews(renewal, say) }] : []),
        ...links(say("mail.manage"), manage),
      ],
    };
  },
  example: Effect.map(example, ({ title, amount, nextMonth, link }) => ({
    title,
    renewal: { amount, every: "month" as const, on: nextMonth, isAutomatic: true },
    manage: link,
  })),
});

export const startsLaterEmail = defineEmail({
  id: "payments.starts_later",
  title: forStaff.said("email.starts_later"),
  when: forStaff.said("email.starts_laterWhen"),
  says: forVisitors,
  texts: { subject: "mail.starts", heading: "mail.startsHeading", opening: "mail.startsWhy" },
  labels: { ...labels, ...amountLabel, day: forStaff.said("value.startsOn") },
  write: ({ title, amount, on, manage }: Sale & { on: Day; manage: string }, reader) => {
    const say = forVisitors.in(reader);
    return {
      values: { title, amount, day: on },
      parts: [
        { table: [], total: [say("mail.due"), reading(reader).money(amount)] },
        ...links(say("mail.manage"), manage),
      ],
    };
  },
  example: Effect.map(example, ({ title, amount, nextMonth, link }) => ({
    title,
    amount,
    on: nextMonth,
    manage: link,
  })),
});

/** The three emails about money that isn't ours any more. The amount stands below in any case. */
const moneyBack = (label: "mail.goesBack" | "mail.takenBack") =>
  ({
    labels: { ...labels, ...amountLabel },
    write: ({ title, amount }: Sale, reader: Parameters<typeof forVisitors.in>[0]) => ({
      values: { title, amount },
      parts: [
        {
          table: [],
          total: [forVisitors.in(reader)(label), reading(reader).money(amount)] as const,
        },
      ],
    }),
    example: Effect.map(example, ({ title, amount }) => ({ title, amount })),
  }) as const;

export const backEmail = defineEmail({
  id: "payments.back",
  title: forStaff.said("email.back"),
  when: forStaff.said("email.backWhen"),
  says: forVisitors,
  texts: { subject: "mail.back", heading: "mail.backHeading", opening: "mail.backWhy" },
  ...moneyBack("mail.goesBack"),
});

export const disputedEmail = defineEmail({
  id: "payments.disputed",
  title: forStaff.said("email.disputed"),
  when: forStaff.said("email.disputedWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.disputed",
    heading: "mail.disputedHeading",
    opening: "mail.disputedWhy",
  },
  ...moneyBack("mail.takenBack"),
});

/** The money came for something that is gone. */
export const lateEmail = defineEmail({
  id: "payments.late",
  title: forStaff.said("email.late"),
  when: forStaff.said("email.lateWhen"),
  says: forVisitors,
  texts: { subject: "mail.back", heading: "mail.backHeading", opening: "mail.late" },
  ...moneyBack("mail.goesBack"),
});

export const failedEmail = defineEmail({
  id: "payments.failed",
  title: forStaff.said("email.failed"),
  when: forStaff.said("email.failedWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.failed",
    heading: "mail.failedHeading",
    opening: "mail.failedWhy",
    button: "mail.failedLink",
  },
  labels: { ...labels, ...amountLabel },
  write: (
    sale: Sale & {
      /** `null` once nobody can pay it any more. */
      readonly pay: string | null;
      /** When the plan ends without a payment. */
      readonly ends: Day | null;
      readonly manage: string | null;
    },
    reader,
  ) => {
    const { title, amount, pay, ends, manage } = sale;
    const say = forVisitors.in(reader);
    return {
      values: { title, amount },
      url: pay ?? undefined,
      parts: [
        ...(pay === null
          ? [{ text: say("mail.failedSale") }]
          : [{ table: [], total: [say("mail.due"), reading(reader).money(amount)] as const }]),
        ...(ends ? [{ text: say("mail.failedPlan", { day: ends }) }] : []),
        ...links(say("mail.manage"), manage),
      ],
    };
  },
  example: Effect.map(example, ({ title, amount, nextMonth, link }) => ({
    title,
    amount,
    pay: link,
    ends: nextMonth,
    manage: link,
  })),
});

export const toPayEmail = defineEmail({
  id: "payments.to_pay",
  title: forStaff.said("email.to_pay"),
  when: forStaff.said("email.to_payWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.toPay",
    heading: "mail.toPayHeading",
    opening: "mail.toPayWhy",
    button: "mail.payHere",
  },
  labels: { ...labels, ...amountLabel, day: forStaff.said("value.dueOn") },
  write: (sale: Sale & { due: Day; ends: Day; pay: string; manage: string }, reader) => {
    const { title, amount, due, ends, pay, manage } = sale;
    const say = forVisitors.in(reader);
    return {
      values: { title, amount, day: due },
      url: pay,
      parts: [
        { table: [], total: [say("mail.due"), reading(reader).money(amount)] },
        { text: say("mail.toPayEnds", { day: ends }) },
        ...links(say("mail.manage"), manage),
      ],
    };
  },
  example: Effect.map(example, ({ title, amount, today, nextMonth, link }) => ({
    title,
    amount,
    due: today,
    ends: nextMonth,
    pay: link,
    manage: link,
  })),
});

export const stoppedEmail = defineEmail({
  id: "payments.stopped",
  title: forStaff.said("email.stopped"),
  when: forStaff.said("email.stoppedWhen"),
  says: forVisitors,
  texts: { subject: "mail.stopped", heading: "mail.stoppedHeading", opening: "mail.stoppedWhy" },
  labels: { ...labels, day: forStaff.said("value.endsOn") },
  write: ({ title, ends, manage }: { title: string; ends: Day; manage: string }, reader) => ({
    values: { title, day: ends },
    parts: links(forVisitors.in(reader)("mail.stoppedKeep"), manage),
  }),
  example: Effect.map(example, ({ title, nextMonth, link }) => ({
    title,
    ends: nextMonth,
    manage: link,
  })),
});

export const overEmail = defineEmail({
  id: "payments.over",
  title: forStaff.said("email.over"),
  when: forStaff.said("email.overWhen"),
  says: forVisitors,
  texts: { subject: "mail.over", heading: "mail.overHeading", opening: "mail.overWhy" },
  labels,
  write: ({ title }: Pick<Sale, "title">) => ({ values: { title }, parts: [] }),
  example: Effect.map(example, ({ title }) => ({ title })),
});

export const paymentEmails = [
  paidEmail,
  freeEmail,
  startsLaterEmail,
  backEmail,
  disputedEmail,
  lateEmail,
  failedEmail,
  toPayEmail,
  stoppedEmail,
  overEmail,
];
