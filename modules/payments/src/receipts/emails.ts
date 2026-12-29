import type { Reader } from "@repo/definition/texts";
import { moneyText } from "@repo/definition/values";
import type { EmailPart, SubscriptionRenewal } from "@repo/definition/wire";
import { Call, defineEmail, Site } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Amount } from "../provider/index.ts";
import type { Every } from "../rules/periods.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";

/** What was sold, and for how much. */
interface Sale {
  readonly title: string;
  readonly amount: Amount;
}
/** An invoice or a credit note, with its page. */
interface Issued {
  readonly kind: "invoice" | "credit_note";
  readonly number: string;
  readonly url: string;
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

/** It hangs on the email too, if somebody could make the PDF. */
const documentLink = (document: Issued | null, reader: Reader) => {
  if (!document) return [];
  const { kind, number, url } = document;
  const label = kind === "invoice" ? "mail.invoice" : "mail.creditNote";
  return links(forVisitors.in(reader)(label, { number }), url);
};

const monthly = 30 * 86_400_000;

/** A sale as this site could have one, for the examples. */
const example = Effect.gen(function* () {
  const { payments, timeZone } = (yield* Call).release.definition;
  const [currency = "EUR"] = Object.keys(payments?.currencies ?? {});
  const now = yield* Clock.currentTimeMillis;
  const link = (yield* Site).address;
  const tax = payments?.tax ?? null;
  const issued = (kind: Issued["kind"], number: string) => tax && { kind, number, url: link };
  return {
    title: "Singing for beginners",
    amount: { minorUnits: 180_000, currency },
    today: { day: now, timeZone },
    nextMonth: { day: now + monthly, timeZone },
    link,
    tax,
    invoice: issued("invoice", "INV-0001"),
    creditNote: issued("credit_note", "CN-0001"),
  };
});

/** Whether the next payment is charged by itself, and when. */
interface Renewal {
  readonly amount: Amount;
  readonly every: Every;
  readonly on: Day;
  readonly collection: SubscriptionRenewal;
  /** For a price in parts. After the last one nothing more is charged. */
  readonly parts: { readonly paid: number; readonly of: number } | null;
}

function receiptExample(kind: "once" | "order" | "renewal" | "instalment" | "invoice") {
  return Effect.map(example, ({ title, amount, today, nextMonth, link, tax }) => {
    const repeats = kind === "renewal" || kind === "instalment";
    const renewal: Renewal | null = repeats
      ? {
          amount,
          every: "month",
          on: nextMonth,
          collection: "automatic",
          parts: kind === "instalment" ? { paid: 1, of: 3 } : null,
        }
      : null;
    return {
      title: kind === "order" ? "Order 1282" : title,
      amount,
      on: today,
      credit: null,
      tax,
      document:
        kind === "invoice" ? { kind: "invoice" as const, number: "INV-0001", url: link } : null,
      renewal,
      manage: repeats ? link : null,
      about: kind === "order" ? [{ things: [{ title: "Moor jumper", detail: "Moss, S" }] }] : [],
    };
  });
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
      /** What the time was worth that the buyer hadn't used. */
      readonly credit: Amount | null;
      readonly tax: {
        readonly name: string;
        readonly percent: number;
      } | null;
      readonly document: Issued | null;
      readonly renewal: Renewal | null;
      readonly manage: string | null;
      /** What the shop says of an order: its things, and where they go. */
      readonly about: readonly EmailPart[];
    },
    reader,
  ) => {
    const { title, amount, on, credit, tax, document, renewal, manage, about } = sale;
    const say = forVisitors.in(reader);
    const { money } = reading(reader);
    return {
      values: { title, amount, day: on },
      parts: [
        {
          table: [[title, money(amount)]],
          total: [say("mail.total"), money(amount)],
        },
        ...(credit ? [{ small: say("mail.credit", { amount: credit }) }] : []),
        ...(tax
          ? [
              {
                small: say("mail.tax", { percent: tax.percent, tax: tax.name }),
              },
            ]
          : []),
        ...documentLink(document, reader),
        ...about,
        ...(renewal ? [{ text: renews(renewal, say) }] : []),
        ...links(say("mail.manage"), manage),
      ],
    };
  },
  exampleLabel: forStaff.said("email.once"),
  example: receiptExample("once"),
  examples: [
    { id: "order", label: forStaff.said("email.order"), facts: receiptExample("order") },
    { id: "renewal", label: forStaff.said("email.renewal"), facts: receiptExample("renewal") },
    {
      id: "instalment",
      label: forStaff.said("email.instalment"),
      facts: receiptExample("instalment"),
    },
    { id: "invoice", label: forStaff.said("email.invoice"), facts: receiptExample("invoice") },
  ],
});

const renews = (
  { amount, every, on, collection, parts }: Renewal,
  say: ReturnType<typeof forVisitors.in>,
) => {
  const part = parts && { paid: String(parts.paid), times: String(parts.of) };
  if (parts && parts.paid >= parts.of) return say("mail.lastPart", { times: String(parts.of) });
  if (collection === "off") return say("lasts", { day: on });
  if (collection === "stopping" || collection === "enrolling")
    return `${say("lasts", { day: on })} ${say(collection)}`;
  if (collection === "held") return say("mail.held", { day: on });
  const next =
    collection === "automatic" || collection === "provider"
      ? say("mail.renews", { amount, every: forVisitors.said(every), day: on })
      : say("mail.renewsByLink", { amount, day: on });
  return part ? `${say("mail.part", part)} ${next}` : next;
};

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
    renewal: {
      amount,
      every: "month" as const,
      on: nextMonth,
      collection: "automatic" as const,
      parts: null,
    },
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

interface GoneBack extends Sale {
  readonly about?: readonly EmailPart[];
  readonly document: Issued | null;
}
/** The emails about money that isn't ours any more. The amount stands below in any case. */
const moneyBack = (label: "mail.goesBack" | "mail.takenBack") =>
  ({
    labels: { ...labels, ...amountLabel },
    write: ({ title, amount, document, about = [] }: GoneBack, reader: Reader) => ({
      values: { title, amount },
      parts: [
        {
          table: [],
          total: [forVisitors.in(reader)(label), reading(reader).money(amount)] as const,
        },
        ...documentLink(document, reader),
        ...about,
      ],
    }),
    example: Effect.map(example, ({ title, amount }): GoneBack => ({
      title,
      amount,
      document: null,
    })),
  }) as const;

export const backEmail = defineEmail({
  id: "payments.back",
  title: forStaff.said("email.back"),
  when: forStaff.said("email.backWhen"),
  says: forVisitors,
  texts: { subject: "mail.back", heading: "mail.backHeading", opening: "mail.backWhy" },
  ...moneyBack("mail.goesBack"),
  example: Effect.map(example, ({ title, amount, creditNote }) => ({
    title,
    amount,
    document: creditNote,
  })),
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

interface LateDocument {
  readonly title: string;
  readonly document: Issued;
}
/** The two emails with a document that had to wait. The link is there also if nobody could print it. */
const lateDocument = (kind: Issued["kind"], number: string) =>
  ({
    labels: { ...labels, number: forStaff.said("value.number") },
    write: ({ title, document }: LateDocument, reader: Reader) => ({
      values: { title, number: document.number },
      parts: documentLink(document, reader),
    }),
    example: Effect.map(example, ({ title, link }): LateDocument => ({
      title,
      document: { kind, number, url: link },
    })),
  }) as const;

export const lateInvoiceEmail = defineEmail({
  id: "payments.late_invoice",
  title: forStaff.said("email.late_invoice"),
  when: forStaff.said("email.late_invoiceWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.lateInvoice",
    heading: "mail.lateInvoiceHeading",
    opening: "mail.lateInvoiceWhy",
  },
  ...lateDocument("invoice", "INV-0001"),
});

export const lateCreditNoteEmail = defineEmail({
  id: "payments.late_credit_note",
  title: forStaff.said("email.late_credit"),
  when: forStaff.said("email.late_creditWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.lateCredit",
    heading: "mail.lateCreditHeading",
    opening: "mail.lateCreditWhy",
  },
  ...lateDocument("credit_note", "CN-0001"),
});

export const correctedEmail = defineEmail({
  id: "payments.corrected",
  title: forStaff.said("email.corrected"),
  when: forStaff.said("email.correctedWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.corrected",
    heading: "mail.correctedHeading",
    opening: "mail.correctedWhy",
  },
  labels: { ...labels, number: forStaff.said("value.number") },
  write: (
    { title, invoice, credit }: { title: string; invoice: Issued; credit: Issued | null },
    reader,
  ) => ({
    values: { title, number: invoice.number },
    parts: [...documentLink(invoice, reader), ...documentLink(credit, reader)],
  }),
  example: Effect.map(example, ({ title, link }) => ({
    title,
    invoice: { kind: "invoice" as const, number: "INV-0002", url: link },
    credit: { kind: "credit_note" as const, number: "CN-0001", url: link },
  })),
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
    sale: Sale & { readonly manage: string | null } & (
        | { readonly providerRetry: true; readonly ends: Day }
        | { readonly pay: string | null; readonly ends: Day | null }
      ),
    reader,
  ) => {
    const { title, amount, ends, manage } = sale;
    const say = forVisitors.in(reader);
    if ("providerRetry" in sale)
      return {
        values: { title, amount },
        parts: [
          { text: say("mail.providerRetry") },
          { text: say("mail.toPayEnds", { day: sale.ends }) },
          ...links(say("mail.manage"), manage),
        ],
      };
    const { pay } = sale;
    return {
      values: { title, amount },
      url: pay ?? undefined,
      parts: [
        ...(pay === null
          ? [{ text: say("mail.failedSale") }]
          : toPay({ amount, due: null, ends: false }, reader)),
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

/** Staff had written down money that never came. */
export const mistakenEmail = defineEmail({
  id: "payments.mistaken",
  title: forStaff.said("email.mistaken"),
  when: forStaff.said("email.mistakenWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.mistaken",
    heading: "mail.mistakenHeading",
    opening: "mail.mistakenWhy",
    button: "mail.payHere",
  },
  labels: { ...labels, ...amountLabel },
  write: (
    {
      title,
      amount,
      document,
      pay,
      due,
      ends,
    }: GoneBack &
      Pick<OpenBill, "due" | "ends"> & {
        /** Where they pay it now. `null` if it is cancelled too. */
        readonly pay: string | null;
      },
    reader,
  ) => {
    const say = forVisitors.in(reader);
    return {
      values: { title, amount },
      url: pay ?? undefined,
      parts: [
        ...(pay === null
          ? [{ text: say("mail.mistakenOver") }]
          : toPay({ amount, due, ends }, reader)),
        ...documentLink(document, reader),
      ],
    };
  },
  example: Effect.map(example, ({ title, amount, creditNote, link, nextMonth }) => ({
    title,
    amount,
    document: creditNote,
    pay: link,
    due: nextMonth,
    ends: false,
  })),
});

/** For money that staff took themselves, so no bank brings it back. */
export const backByHandEmail = defineEmail({
  id: "payments.back_by_hand",
  title: forStaff.said("email.backByHand"),
  when: forStaff.said("email.backByHandWhen"),
  says: forVisitors,
  texts: { subject: "mail.back", heading: "mail.backHeading", opening: "mail.backByHandWhy" },
  ...moneyBack("mail.goesBack"),
});

interface OpenBill extends Sale {
  readonly pay: string;
  /** The last day to pay it. */
  readonly due: Day | null;
  /** Whether the order that it is for is cancelled then. */
  readonly ends: boolean;
}

/** What stands below the button of a bill. */
const toPay = (
  { amount, due, ends }: Pick<OpenBill, "amount" | "due" | "ends">,
  reader: Reader,
) => {
  const say = forVisitors.in(reader);
  return [
    { table: [], total: [say("mail.due"), reading(reader).money(amount)] as const },
    ...(due ? [{ text: say("payBy", { day: due }) }] : []),
    ...(due && ends ? [{ text: say("orderEnds") }] : []),
  ];
};
const writeBill = ({ title, pay, ...bill }: OpenBill, reader: Reader) => ({
  values: { title, amount: bill.amount },
  url: pay,
  parts: toPay(bill, reader),
});
const exampleBill = ({
  title,
  amount,
  link,
  nextMonth,
}: Effect.Success<typeof example>): OpenBill => ({
  title,
  amount,
  pay: link,
  due: nextMonth,
  ends: false,
});

export const billEmail = defineEmail({
  id: "payments.bill",
  title: forStaff.said("email.bill"),
  when: forStaff.said("email.billWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.bill",
    heading: "mail.billHeading",
    opening: "mail.billWhy",
    button: "mail.payHere",
  },
  labels: { ...labels, ...amountLabel },
  write: writeBill,
  example: Effect.map(example, exampleBill),
});

export const billDueEmail = defineEmail({
  id: "payments.bill_due",
  title: forStaff.said("email.billDue"),
  when: forStaff.said("email.billDueWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.billDue",
    heading: "mail.billDueHeading",
    opening: "mail.billDueWhy",
    button: "mail.payHere",
  },
  labels: { ...labels, ...amountLabel },
  write: writeBill,
  example: Effect.map(example, exampleBill),
});

export const chargeSoonEmail = defineEmail({
  id: "payments.charge_soon",
  title: forStaff.said("email.chargeSoon"),
  when: forStaff.said("email.chargeSoonWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.chargeSoon",
    heading: "mail.chargeSoonHeading",
    opening: "mail.chargeSoonWhy",
    button: "mail.manage",
  },
  labels: { ...labels, ...amountLabel, day: forStaff.said("value.dueOn") },
  write: (
    { title, amount, day, card, manage }: Sale & { day: Day; card: string; manage: string },
    reader,
  ) => ({
    values: { title, amount, day },
    url: manage,
    parts: [{ text: forVisitors.in(reader)("mail.chargeSoonCard", { card }) }],
  }),
  example: Effect.map(example, ({ title, amount, nextMonth, link }) => ({
    title,
    amount,
    day: nextMonth,
    card: "Visa 4242",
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

export const breakEmail = defineEmail({
  id: "payments.break",
  title: forStaff.said("email.break"),
  when: forStaff.said("email.breakWhen"),
  says: forVisitors,
  texts: { subject: "mail.break", heading: "mail.breakHeading", opening: "mail.breakWhy" },
  labels: { ...labels, day: forStaff.said("value.goesOn") },
  write: (
    { title, day, amount, due, manage }: Sale & { day: Day; due: Day; manage: string },
    reader,
  ) => {
    const say = forVisitors.in(reader);
    return {
      values: { title, day },
      parts: [
        { text: say("mail.breakNext", { amount: reading(reader).money(amount), day: due }) },
        ...links(say("mail.manage"), manage),
      ],
    };
  },
  example: Effect.map(example, ({ title, amount, today, nextMonth, link }) => ({
    title,
    day: today,
    amount,
    due: nextMonth,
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
  write: (
    { title, ends, resume }: { title: string; ends: Day; resume: string | null },
    reader,
  ) => ({
    values: { title, day: ends },
    parts: links(forVisitors.in(reader)("mail.stoppedKeep"), resume),
  }),
  example: Effect.map(example, ({ title, nextMonth, link }) => ({
    title,
    ends: nextMonth,
    resume: link,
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
  lateInvoiceEmail,
  backEmail,
  backByHandEmail,
  lateCreditNoteEmail,
  correctedEmail,
  disputedEmail,
  lateEmail,
  mistakenEmail,
  failedEmail,
  billEmail,
  billDueEmail,
  chargeSoonEmail,
  toPayEmail,
  breakEmail,
  stoppedEmail,
  overEmail,
];
