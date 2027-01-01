import { type RecordName, records } from "@repo/data/contract";
import { startOfDay, dayOf, hour } from "@repo/definition/time";
import { nameWithOwner, wireDate, wireMoney } from "@repo/definition/wire";
import { Email } from "@repo/email";
import {
  ask,
  Call,
  Events,
  type EventPayload,
  readerFor,
  rowsOf,
  tell as tellShop,
  transaction,
  log,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import { RecordName as RecordNameSchema, type Payment, type Subscription } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { orderMoney, type Payment as ShownPayment } from "../contract/index.ts";
import { documentJob, doAt, newsJob } from "../jobs.ts";
import { buyerOfRow, presentPayment, presentSubscription } from "../reading/present.ts";
import { RefundProgress } from "../reading/refunds.ts";
import { endsUnpaid as graceEnds, shownRenewal } from "../renewing/calendar.ts";
import { endOfPlan } from "../renewing/next-payment.ts";
import { wayOf } from "../rules/by-hand.ts";
import { endsUnpaid } from "../settling/order-changed.ts";
import { manageUrl, payUrl } from "../starting/addresses.ts";
import { newsKinds } from "./announce.ts";
import { creditNoteFor, findCorrection, invoiceFor } from "./documents.ts";
import {
  backByHandEmail,
  backEmail,
  chargeSoonEmail,
  correctedEmail,
  billDueEmail,
  billEmail,
  breakEmail,
  disputedEmail,
  failedEmail,
  freeEmail,
  lateEmail,
  mistakenEmail,
  overEmail,
  paidEmail,
  startsLaterEmail,
  stoppedEmail,
  toPayEmail,
} from "./emails.ts";

const News = Schema.Struct({
  id: Schema.String,
  what: Schema.Literals(newsKinds),
  payment_id: Schema.NullOr(Schema.String),
  subscription_id: Schema.NullOr(Schema.String),
  details: Schema.fromJsonString(
    Schema.Struct({
      amount: Schema.optionalKey(Schema.Int),
      terms: Schema.optionalKey(Schema.String),
      refunded: Schema.optionalKey(Schema.Int),
      approval: Schema.optionalKey(Schema.NullOr(Schema.String)),
      progress: Schema.optionalKey(RefundProgress),
      transfer: Schema.optionalKey(
        Schema.Struct({
          approval: Schema.String,
          reference: Schema.String,
          amount: Schema.Int,
          currency: Schema.String,
          at: Schema.Int,
        }),
      ),
      first: Schema.optionalKey(Schema.Boolean),
      due: Schema.optionalKey(Schema.Int),
      removed: Schema.optionalKey(Schema.Array(RecordNameSchema)),
      disputed: Schema.optionalKey(Schema.Boolean),
      /** There never was any money. */
      mistaken: Schema.optionalKey(Schema.Boolean),
      /** Whoever tried to pay, who can be somebody else than the buyer. */
      to: Schema.optionalKey(Schema.NullOr(Schema.String)),
      /** The name that staff gave it. */
      correction: Schema.optionalKey(Schema.String),
    }),
  ),
  told_at: Schema.NullOr(Schema.Int),
});
type News = typeof News.Type;
const readNews = rowsOf(News);

type Issued = Effect.Success<ReturnType<typeof makeDocument>>;

/** What an email or an event is about, as it is now. */
interface Subject {
  readonly news: News;
  /** The invoice or the credit note that comes with it. */
  readonly document: Issued;
  readonly payment: Payment | null;
  readonly one: Subscription | null;
}

/** These have a link to pay, so they wait while the buyer may have paid already. */
const asksToPay = new Set<News["what"]>(["asked", "bill_due", "to_pay", "payment_failed"]);

/** Tells the site's handlers and the buyer what happened, each of them once. */
export const sendNews = Effect.fnUntraced(function* (id: string) {
  const { sql, payments, subscriptions } = yield* Books;
  const [news] = yield* readNews(sql`SELECT * FROM payments_news WHERE id = ${id}`);
  if (!news || news.told_at !== null) return;
  const current = yield* payments.one(news.payment_id);
  const payment =
    current && news.details.terms ? yield* payments.offered(current, news.details.terms) : current;
  const one = yield* subscriptions.one(news.subscription_id);
  if (payment && asksToPay.has(news.what) && (yield* mayBePaid([payment.id])).has(payment.id)) {
    yield* doAt(newsJob, id, (yield* Clock.currentTimeMillis) + hour);
    return;
  }
  const subject = { news, payment, one, document: yield* findDocument(news, payment) };
  // The email service sends each of these once, so a crash after it repeats nothing.
  if (news.what !== "transfer") yield* sendEmail(subject);
  const events = yield* eventsAbout(subject);
  const { save } = yield* Events;
  yield* transaction(
    Effect.gen(function* () {
      // Two can have come here for the same news, and only the first one tells the site.
      const told = yield* sql`UPDATE payments_news SET told_at = ${yield* Clock.currentTimeMillis}
        WHERE id = ${id} AND told_at IS NULL RETURNING id`;
      if (!told.length) return;
      for (const { name, payload, extension } of events) {
        const eventId = `${id}:${nameWithOwner(name, extension)}`;
        yield* runTheirs(save(name, payload, extension, eventId));
      }
    }),
  );
});

/** A dispute takes the money, and the buyer owes it all the same. So the invoice stays as it is. */
const makeDocument = Effect.fnUntraced(function* (
  { id, what, details }: News,
  payment: Payment | null,
) {
  const { amount: back = 0, disputed = false } = details;
  if (payment && what === "paid") return yield* invoiceFor(payment);
  if (payment && what === "refunded" && back > 0 && !disputed)
    return yield* creditNoteFor(payment, { news: id, back });
  return null;
});

/** The buyer and the site hear their news in any case. A document that failed gets a job of its own. */
const findDocument = Effect.fnUntraced(function* (news: News, payment: Payment | null) {
  return yield* makeDocument(news, payment).pipe(
    Effect.catchCause(
      Effect.fnUntraced(function* (cause) {
        yield* log.error("A document couldn't be issued", cause);
        yield* doAt(documentJob, news.id);
        return null;
      }),
    ),
  );
});

/** Tries again to issue a document that failed. This job is tried until it works. */
export const issueAgain = Effect.fnUntraced(function* (id: string) {
  const { sql, payments } = yield* Books;
  const [news] = yield* readNews(sql`SELECT * FROM payments_news WHERE id = ${id}`);
  if (news) yield* makeDocument(news, yield* payments.one(news.payment_id));
});

const describeRecords = Effect.fnUntraced(function* (names: readonly RecordName[]) {
  return names.length ? yield* ask(records, "describe", { records: names }) : {};
});

/** Collection names and notes of an extension belong to its own handlers. */
function forSite(payment: ShownPayment) {
  const { subscription } = payment;
  return {
    ...payment,
    opens: null,
    for: null,
    once: null,
    metadata: {},
    subscription: subscription && { ...subscription, opens: null, for: null },
  };
}

const event = (name: string, payload: EventPayload, extension: string | null) => ({
  name,
  payload,
  extension,
});

const paymentEvents = Effect.fnUntraced(function* (payment: Payment, news: News) {
  const { amount, refunded, disputed, mistaken, removed = [], progress, transfer } = news.details;
  const back = news.what === "refunded" || news.what === "came_too_late";
  if (back && (disputed || mistaken || payment.mistaken)) return [];
  const shown = yield* presentPayment(
    refunded === undefined ? payment : { ...payment, refunded },
    progress,
  );
  const names = back ? removed : transfer || payment.renewal ? [] : payment.creates;
  const lists = yield* describeRecords(names);
  const recipients: { sale: ShownPayment; records: typeof lists; extension: string | null }[] = [
    { sale: shown, records: lists, extension: payment.extension },
  ];
  if (payment.extension !== null)
    recipients.push({ sale: forSite(shown), records: {}, extension: null });
  return recipients.flatMap(({ sale, records, extension }) => {
    if (transfer) {
      const { approval, reference, amount, currency, at } = transfer;
      return [
        event(
          "refund.succeeded",
          {
            approval,
            reference,
            payment: sale,
            amount: wireMoney(amount, currency),
            at: wireDate(new Date(at)),
          },
          extension,
        ),
      ];
    }
    if (back) {
      const refund = {
        approval: news.details.approval ?? null,
        payment: sale,
        amount: wireMoney(amount ?? 0, payment.currency),
        removed: records,
      };
      return [event("refund.approved", refund, extension)];
    }
    const paid = event("payment.paid", { payment: sale, created: records }, extension);
    if (!sale.renewal || !sale.subscription) return [paid];
    const renewal = { payment: sale, subscription: sale.subscription };
    return [paid, event("subscription.renewed", renewal, extension)];
  });
});

const eventsAbout = Effect.fnUntraced(function* ({ news, payment, one }: Subject) {
  if (
    payment &&
    (news.what === "paid" ||
      news.what === "refunded" ||
      news.what === "came_too_late" ||
      news.details.transfer)
  )
    return yield* paymentEvents(payment, news);
  const { removed = [], first = false } = news.details;
  if (!one) return [];
  const about = {
    subscription: yield* presentSubscription(one),
    buyer: buyerOfRow(one),
    accountId: one.accountId,
  };
  if (news.what === "payment_failed" && first)
    return [event("subscription.payment_failed", about, one.extension)];
  if (news.what === "cancelled") return [event("subscription.cancelled", about, one.extension)];
  if (news.what === "ended")
    return [
      event(
        "subscription.ended",
        { ...about, removed: yield* describeRecords(removed) },
        one.extension,
      ),
    ];
  return [];
});

const renewalNotices = new Set<News["what"]>([
  "charge_soon",
  "to_pay",
  "payment_failed",
  "starts_later",
  "on_a_break",
]);

/** Tells the buyer, in the language in which they bought it. */
const sendEmail = Effect.fnUntraced(
  function* ({ news, payment, one, document }: Subject) {
    const { definition } = (yield* Call).release;
    const subject = payment ?? one;
    const to = news.details.to ?? subject?.buyerEmail;
    if (!subject || !to) return;
    const { tell } = yield* Email;
    const reader = yield* readerFor(subject.language);
    const attachments = document?.file ? [document.file] : [];
    const sending = {
      to,
      reader,
      once: `payments:${news.id}`,
      secret: false,
      attachments,
    } as const;
    const { title, currency } = subject;
    const money = (minorUnits: number) => ({ minorUnits, currency });
    const on = (day: number) => ({ day, timeZone: definition.timeZone });
    const manage = one ? yield* manageUrl(one) : null;
    const { amount: back = 0, disputed = false, mistaken = false } = news.details;

    const aboutOrder = (kind: "payment" | "refund") =>
      !payment?.goods
        ? Effect.succeed([])
        : tellShop(orderMoney, "receipt", {
            order: payment.goods,
            language: reader.tag,
            recipient: to,
            kind,
          }).pipe(
            Effect.map((parts) => parts.flat()),
            // The buyer still has to hear that their money is there.
            Effect.catchTag("Refusal", (refusal) =>
              Effect.as(log.warning("A receipt lacks what the shop says of it", refusal), []),
            ),
          );
    const collection = one && (yield* shownRenewal(one)).kind;
    if (collection === "held" && renewalNotices.has(news.what)) return;
    switch (news.what) {
      case "paid": {
        if (!payment) return;
        const renewal = one &&
          collection && {
            amount: money(one.price),
            every: one.every,
            on: on(one.paidUntil),
            collection,
            parts: one.times === null ? null : { paid: one.timesPaid, of: one.times },
          };
        const { amount, paidAt, createdAt, credit } = payment;
        if (amount === 0) {
          if (one) yield* tell(freeEmail, { title, renewal, manage }, sending);
          return;
        }
        const receipt = {
          title,
          amount: money(amount),
          on: on(paidAt ?? createdAt),
          credit: credit > 0 ? money(credit) : null,
          tax: payment.tax,
          document,
          renewal,
          manage,
          about: yield* aboutOrder("payment"),
        };
        return yield* tell(paidEmail, receipt, sending);
      }
      case "starts_later": {
        if (!payment || !one || manage === null) return;
        const amount = money(payment.amount);
        return yield* tell(
          startsLaterEmail,
          { title, amount, on: on(one.startsAt), manage },
          sending,
        );
      }
      case "refunded":
        if (mistaken) {
          if (!payment) return;
          const owed = yield* (yield* Books).payments.one(payment.instead);
          const pay = owed?.state === "open" ? yield* payUrl(owed) : null;
          return yield* tell(
            mistakenEmail,
            {
              title,
              amount: money(payment.amount),
              document,
              pay,
              due: dayIn(owed?.dueOn ?? null),
              ends: owed !== null && (yield* endsUnpaid(owed)),
            },
            sending,
          );
        }
        if (back === 0) return;
        return yield* tell(
          disputed ? disputedEmail : (yield* wasTakenByHand(payment)) ? backByHandEmail : backEmail,
          { title, amount: money(back), document, about: yield* aboutOrder("refund") },
          sending,
        );
      case "came_too_late":
        return yield* tell(lateEmail, { title, amount: money(back), document }, sending);
      case "payment_failed": {
        const now = yield* Clock.currentTimeMillis;
        if (one && news.details.due !== undefined) {
          const ends = graceEnds(one);
          if (collection !== "provider" || one.paidUntil !== news.details.due || now >= ends)
            return;
          return yield* tell(
            failedEmail,
            {
              title,
              amount: money(one.price),
              providerRetry: true,
              ends: on(ends),
              manage,
            },
            sending,
          );
        }
        // The next try can have worked before this email went out.
        if (!payment || payment.state === "paid") return;
        // What it is for goes with the last day to pay it.
        const isOver =
          payment.goods === null && payment.heldUntil !== null && payment.heldUntil <= now;
        const failed = {
          title,
          amount: money(payment.amount),
          pay: payment.state === "open" && !isOver ? yield* payUrl(payment) : null,
          ends: one && on(graceEnds(one)),
          manage,
        };
        return yield* tell(failedEmail, failed, sending);
      }
      case "asked":
      case "bill_due": {
        if (payment?.state !== "open") return;
        const today = dayOf(yield* Clock.currentTimeMillis, definition.timeZone);
        // It was right on the last day, and this is later.
        if (news.what === "bill_due" && payment.dueOn !== today) return;
        const amount = money(payment.amount);
        return yield* tell(
          news.what === "asked" ? billEmail : billDueEmail,
          {
            title,
            amount,
            due: dayIn(payment.dueOn),
            ends: yield* endsUnpaid(payment),
            pay: yield* payUrl(payment),
          },
          sending,
        );
      }
      case "invoice_corrected": {
        const correction = yield* findCorrection(news.details.correction ?? "");
        if (!correction) return;
        const files = [correction.invoice.file, correction.credit?.file ?? null].filter(
          (file) => file !== null,
        );
        return yield* tell(
          correctedEmail,
          { title, ...correction },
          { ...sending, attachments: files },
        );
      }
      case "charge_soon": {
        if (!one?.method || !one.renews || manage === null) return;
        const { price, paidUntil, method } = one;
        const next = { amount: money(price), day: on(paidUntil), card: method.label };
        return yield* tell(chargeSoonEmail, { title, ...next, manage }, sending);
      }
      case "to_pay": {
        if (payment?.state !== "open" || !one || manage === null) return;
        const bill = {
          title,
          amount: money(payment.amount),
          due: on(one.paidUntil),
          ends: on(graceEnds(one)),
          pay: yield* payUrl(payment),
          manage,
        };
        return yield* tell(toPayEmail, bill, sending);
      }
      case "on_a_break": {
        if (one?.pausedUntil == null || manage === null) return;
        const { price, pausedUntil, paidUntil } = one;
        const next = { amount: money(price), due: on(paidUntil) };
        return yield* tell(breakEmail, { title, day: on(pausedUntil), ...next, manage }, sending);
      }
      case "cancelled":
        if (!one) return;
        return yield* tell(
          stoppedEmail,
          {
            title,
            ends: on(yield* endOfPlan(one)),
            resume: one.scheduleZone === null ? manage : null,
          },
          sending,
        );
      case "ended":
        if (one?.endedBecause === "payment_failed") yield* tell(overEmail, { title }, sending);
    }
  },
  // The site has no email any more, or the address can't be one. The money is where it should be.
  Effect.catchTag("Refusal", (refusal) =>
    log.warning("An email about a payment wasn't sent", refusal),
  ),
);

/** A date as it stands on a calendar is the same everywhere. */
const dayIn = (date: string | null) =>
  date === null ? null : { day: startOfDay(date, "UTC"), timeZone: "UTC" };

const wasTakenByHand = Effect.fnUntraced(function* (payment: Payment | null) {
  const attempt = yield* (yield* Books).attempts.one(payment?.paidBy ?? null);
  return attempt !== null && wayOf(attempt) !== null;
});
