import { Records, type RecordName } from "@repo/data";
import { Email } from "@repo/email";
import { Call, Events, type EventPayload, readerFor } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { RecordName as RecordNameSchema, type Payment, type Subscription } from "../books/rows.ts";
import { dateText, moneyText } from "../money-text.ts";
import { buyerOfRow, presentPayment, presentSubscription } from "../reading/present.ts";
import { hoursToCharge } from "../renewing/calendar.ts";
import { endOfPlan } from "../renewing/next-payment.ts";
import { graceDays } from "../rules/renewals.ts";
import { manageUrl, payUrl } from "../starting/addresses.ts";
import { forVisitors } from "../texts/index.ts";
import { newsKinds } from "./announce.ts";

const day = 86_400_000;

const News = Schema.Struct({
  id: Schema.String,
  what: Schema.Literals(newsKinds),
  payment_id: Schema.NullOr(Schema.String),
  subscription_id: Schema.NullOr(Schema.String),
  details: Schema.fromJsonString(
    Schema.Struct({
      amount: Schema.optionalKey(Schema.Int),
      first: Schema.optionalKey(Schema.Boolean),
      removed: Schema.optionalKey(Schema.Array(RecordNameSchema)),
      disputed: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  told_at: Schema.NullOr(Schema.Int),
});
type News = typeof News.Type;
const readNews = Schema.decodeUnknownEffect(Schema.Array(News));

/** What an email or an event is about, as it is now. */
interface Subject {
  readonly news: News;
  readonly payment: Payment | null;
  readonly one: Subscription | null;
}

/** Tells the site's handlers and the buyer what happened, each of them once. */
export const sendNews = Effect.fnUntraced(function* (id: string) {
  const { sql, save, payments, subscriptions, changedIf } = yield* Books;
  const [news] = yield* Effect.orDie(
    readNews(yield* sql<object>`SELECT * FROM payments_news WHERE id = ${id}`),
  );
  if (!news || news.told_at !== null) return;
  const payment = yield* payments.one(news.payment_id);
  const one = yield* subscriptions.one(news.subscription_id);
  const subject = { news, payment, one };
  // The email service sends each of these once, so a crash after it repeats nothing.
  yield* sendEmail(subject);
  const event = yield* eventAbout(subject);
  const extension = (payment ?? one)?.extension ?? null;
  const events = event ? yield* (yield* Events).save(event.name, event.payload, extension) : [];
  yield* save(
    together(
      changedIf(sql`SELECT 1 FROM payments_news WHERE id = ${id} AND told_at IS NOT NULL`),
      sql`UPDATE payments_news SET told_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`,
      events,
    ),
  ).pipe(Effect.catchTag("RuleBroken", () => Effect.void));
});

const describeRecords = Effect.fnUntraced(function* (names: readonly RecordName[]) {
  return names.length ? yield* (yield* Records).describe(names) : {};
});

/** The event for the site's handlers, or `null` if only the buyer hears of it. */
const eventAbout = Effect.fnUntraced(function* ({ news, payment, one }: Subject) {
  // Whoever sells it tells the site about it.
  if (payment && payment.goods !== null) return null;
  const event = (name: string, payload: EventPayload) => ({ name, payload });
  const { removed = [], first = false } = news.details;
  if (payment && news.what === "paid")
    return event("payment.paid", {
      payment: yield* presentPayment(payment),
      created: payment.renewal ? {} : yield* describeRecords(payment.creates),
    });
  if (payment && news.what === "refunded")
    return event("payment.refunded", {
      payment: yield* presentPayment(payment),
      removed: yield* describeRecords(removed),
    });
  if (!one) return null;
  const about = {
    subscription: yield* presentSubscription(one),
    buyer: buyerOfRow(one),
    accountId: one.accountId,
  };
  if (news.what === "payment_failed" && first) return event("subscription.payment_failed", about);
  if (news.what === "cancelled") return event("subscription.cancelled", about);
  if (news.what === "ended")
    return event("subscription.ended", { ...about, removed: yield* describeRecords(removed) });
  return null;
});

const sendEmail = Effect.fnUntraced(function* (subject: Subject) {
  const { news, payment, one } = subject;
  const to = (payment ?? one)?.buyerEmail;
  const written = to ? yield* write(subject) : null;
  if (!to || !written) return;
  const { send } = yield* Email;
  const [title, ...paragraphs] = written;
  yield* send({
    to,
    subject: title,
    text: paragraphs.filter((text) => text !== null).join("\n\n"),
    once: `payments:${news.id}`,
    secret: false,
  }).pipe(
    // The site has no email any more, or the address can't be one. The money is where it should be.
    Effect.catchTag("Refusal", (refusal) =>
      Effect.logWarning("An email about a payment wasn't sent", refusal),
    ),
  );
});

type Written = readonly [subject: string, ...paragraphs: (string | null)[]];

/** The words of the email, or `null` if there is none for this. */
const write = Effect.fnUntraced(function* ({ news, payment, one }: Subject) {
  const { definition } = (yield* Call).release;
  const subject = payment ?? one;
  if (!subject) return null;
  const reader = yield* readerFor(subject.language);
  const say = forVisitors.in(reader);
  const { title, currency } = subject;
  const money = (minor: number) => moneyText({ minor, currency }, reader.locale);
  const date = (time: number) => dateText(time, reader.locale, definition.timeZone);
  const manage = one ? say("mail.manage", { link: yield* manageUrl(one) }) : null;
  const graceEnds = one ? date(one.paidUntil + graceDays * day) : "";

  switch (news.what) {
    case "paid": {
      if (!payment || (payment.amount === 0 && !one)) return null;
      const { tax } = definition.payments ?? {};
      const isAutomatic = one !== null && (yield* willCharge(one));
      return [
        say("mail.receipt", { title }),
        payment.amount > 0
          ? say("mail.paid", {
              amount: money(payment.amount),
              title,
              day: date(payment.paidAt ?? payment.createdAt),
            })
          : say("mail.nothing", { title }),
        payment.lines.length > 0
          ? payment.lines.map((line) => `${line.title}: ${money(line.minor)}`).join("\n")
          : null,
        payment.credit > 0 ? say("mail.credit", { amount: money(payment.credit) }) : null,
        tax && payment.amount > 0
          ? say("mail.tax", { percent: tax.percent, tax: tax.name, number: tax.number })
          : null,
        one &&
          (isAutomatic
            ? say("mail.renews", {
                amount: money(one.price),
                every: say(one.every),
                day: date(one.paidUntil),
              })
            : say("mail.renewsByLink", { amount: money(one.price), day: date(one.paidUntil) })),
        manage,
      ] satisfies Written;
    }
    case "starts_later":
      return payment && one
        ? ([
            say("mail.starts", { title }),
            say("mail.startsWhy", { amount: money(payment.amount), day: date(one.startsAt) }),
            manage,
          ] satisfies Written)
        : null;
    case "refunded": {
      const { amount = 0, disputed = false } = news.details;
      if (amount === 0) return null;
      return (
        disputed
          ? [
              say("mail.disputed", { title }),
              say("mail.disputedWhy", { amount: money(amount), title }),
            ]
          : [say("mail.back", { title }), say("mail.backWhy", { amount: money(amount), title })]
      ) satisfies Written;
    }
    case "came_too_late":
      return [
        say("mail.back", { title }),
        say("mail.late", { amount: money(news.details.amount ?? 0), title }),
      ] satisfies Written;
    case "payment_failed": {
      if (!payment) return null;
      const link = say("mail.failedLink", { link: yield* payUrl(payment) });
      return [
        say("mail.failed", { title }),
        say("mail.failedWhy", { amount: money(payment.amount), title }),
        one ? say("mail.failedPlan", { day: graceEnds }) : null,
        payment.state === "open" ? link : say("mail.failedSale"),
        manage,
      ] satisfies Written;
    }
    case "to_pay":
      return payment?.state === "open" && one
        ? ([
            say("mail.toPay", { title }),
            say("mail.toPayWhy", {
              amount: money(payment.amount),
              title,
              day: date(one.paidUntil),
            }),
            say("mail.payHere", { link: yield* payUrl(payment) }),
            say("mail.toPayEnds", { day: graceEnds }),
            manage,
          ] satisfies Written)
        : null;
    case "cancelled":
      return one
        ? ([
            say("mail.stopped", { title }),
            say("mail.stoppedWhy", { day: date(yield* endOfPlan(one)) }),
            say("mail.stoppedKeep", { link: yield* manageUrl(one) }),
          ] satisfies Written)
        : null;
    case "ended":
      return one?.endedBecause === "payment_failed"
        ? ([say("mail.over", { title }), say("mail.overWhy")] satisfies Written)
        : null;
  }
});

const willCharge = (one: Subscription) =>
  hoursToCharge(one).pipe(
    Effect.map((hours) => hours !== null),
    Effect.orElseSucceed(() => false),
  );
