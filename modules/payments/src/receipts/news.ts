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
import type { Payment, Subscription } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { orderMoney, type Payment as ShownPayment } from "../contract/index.ts";
import { documentJob, doAt, newsJob } from "../jobs.ts";
import { buyerOfRow, presentPayment, presentSubscription } from "../reading/present.ts";
import type { RefundProgress } from "../reading/refunds.ts";
import { endsUnpaid as graceEnds, shownRenewal } from "../renewing/calendar.ts";
import { endOfPlan } from "../renewing/next-payment.ts";
import { wayOf } from "../rules/by-hand.ts";
import { endsUnpaid } from "../settling/order-changed.ts";
import { manageUrl, payUrl } from "../starting/addresses.ts";
import { News } from "./announce.ts";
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

const Row = Schema.Struct({
  id: Schema.String,
  news: Schema.fromJsonString(News),
  payment_id: Schema.NullOr(Schema.String),
  subscription_id: Schema.NullOr(Schema.String),
  told_at: Schema.NullOr(Schema.Int),
});
const readRows = rowsOf(Row);

type NewsOf<Tag extends News["_tag"]> = Extract<News, { _tag: Tag }>;

const findNews = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Books;
  const [found] = yield* readRows(sql`SELECT id, json_set(details, '$._tag', what) AS news,
      payment_id, subscription_id, told_at FROM payments_news WHERE id = ${id}`);
  return found;
});

type Issued = Effect.Success<ReturnType<typeof makeDocument>>;

/** What an email or an event is about, as it is now. */
interface Subject {
  readonly id: string;
  readonly news: News;
  /** The invoice or the credit note that comes with it. */
  readonly document: Issued;
  readonly payment: Payment | null;
  readonly one: Subscription | null;
}

/** These have a link to pay, so they wait while the buyer may have paid already. */
const asksToPay = new Set<News["_tag"]>(["asked", "bill_due", "to_pay", "payment_failed"]);

/** Tells the site's handlers and the buyer what happened, each of them once. */
export const sendNews = Effect.fnUntraced(function* (id: string) {
  const { sql, payments, subscriptions } = yield* Books;
  const found = yield* findNews(id);
  if (!found || found.told_at !== null) return;
  const { news } = found;
  const current = yield* payments.one(found.payment_id);
  const payment =
    current && news._tag === "came_too_late" && news.terms !== null
      ? yield* payments.offered(current, news.terms)
      : current;
  const one = yield* subscriptions.one(found.subscription_id);
  if (payment && asksToPay.has(news._tag) && (yield* mayBePaid([payment.id])).has(payment.id)) {
    yield* doAt(newsJob, id, (yield* Clock.currentTimeMillis) + hour);
    return;
  }
  const subject = { id, news, payment, one, document: yield* findDocument(id, news, payment) };
  // The email service sends each of these once, so a crash after it repeats nothing.
  if (news._tag !== "transfer") yield* sendEmail(subject);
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
const makeDocument = Effect.fnUntraced(function* (id: string, news: News, payment: Payment | null) {
  if (payment && news._tag === "paid") return yield* invoiceFor(payment);
  if (payment && news._tag === "refunded" && news.amount > 0 && !news.disputed)
    return yield* creditNoteFor(payment, { news: id, back: news.amount });
  return null;
});

/** The buyer and the site hear their news in any case. A document that failed gets a job of its own. */
const findDocument = Effect.fnUntraced(function* (id: string, news: News, payment: Payment | null) {
  return yield* makeDocument(id, news, payment).pipe(
    Effect.catchCause(
      Effect.fnUntraced(function* (cause) {
        yield* log.error("A document couldn't be issued", cause);
        yield* doAt(documentJob, id);
        return null;
      }),
    ),
  );
});

/** Tries again to issue a document that failed. This job is tried until it works. */
export const issueAgain = Effect.fnUntraced(function* (id: string) {
  const found = yield* findNews(id);
  if (!found) return;
  const { payments } = yield* Books;
  yield* makeDocument(id, found.news, yield* payments.one(found.payment_id));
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

/** The extension that sold it hears of the whole sale, and the site of what isn't the extension's own. */
const recipientsOf = Effect.fnUntraced(function* (
  payment: Payment,
  names: readonly RecordName[],
  progress?: typeof RefundProgress.Type,
) {
  const sale = yield* presentPayment(payment, progress);
  const records = yield* describeRecords(names);
  const seller = { sale, records, extension: payment.extension };
  if (payment.extension === null) return [seller];
  return [seller, { sale: forSite(sale), records: {}, extension: null }];
});

const paidEvents = Effect.fnUntraced(function* (payment: Payment) {
  const all = yield* recipientsOf(payment, payment.renewal ? [] : payment.creates);
  return all.flatMap(({ sale, records, extension }) => {
    const paid = event("payment.paid", { payment: sale, created: records }, extension);
    if (!sale.renewal || !sale.subscription) return [paid];
    const renewal = { payment: sale, subscription: sale.subscription };
    return [paid, event("subscription.renewed", renewal, extension)];
  });
});

const approvedEvents = Effect.fnUntraced(function* (
  payment: Payment,
  news: NewsOf<"refunded" | "came_too_late">,
) {
  const { refunded, progress, removed, disputed, mistaken }: Partial<NewsOf<"refunded">> =
    news._tag === "refunded" ? news : {};
  if (disputed || mistaken || payment.mistaken) return [];
  const then = refunded === undefined ? payment : { ...payment, refunded };
  const all = yield* recipientsOf(then, removed ?? [], progress);
  const amount = wireMoney(news.amount, payment.currency);
  return all.map(({ sale, records, extension }) =>
    event(
      "refund.approved",
      { approval: news.approval ?? null, payment: sale, amount, removed: records },
      extension,
    ),
  );
});

const succeededEvents = Effect.fnUntraced(function* (
  payment: Payment,
  { transfer: { amount, currency, at, ...transfer } }: NewsOf<"transfer">,
) {
  const all = yield* recipientsOf(payment, []);
  const confirmed = {
    ...transfer,
    amount: wireMoney(amount, currency),
    at: wireDate(new Date(at)),
  };
  return all.map(({ sale, extension }) =>
    event("refund.succeeded", { ...confirmed, payment: sale }, extension),
  );
});

const planEvent = Effect.fnUntraced(function* (
  what: "payment_failed" | "cancelled" | "ended",
  one: Subscription,
  more: EventPayload = {},
) {
  const about = {
    subscription: yield* presentSubscription(one),
    buyer: buyerOfRow(one),
    accountId: one.accountId,
  };
  return event(`subscription.${what}`, { ...about, ...more }, one.extension);
});

const eventsAbout = Effect.fnUntraced(function* ({ news, payment, one }: Subject) {
  switch (news._tag) {
    case "paid":
      return payment ? yield* paidEvents(payment) : [];
    case "refunded":
    case "came_too_late":
      return payment ? yield* approvedEvents(payment, news) : [];
    case "transfer":
      return payment ? yield* succeededEvents(payment, news) : [];
    case "payment_failed":
      return one && news.first ? [yield* planEvent("payment_failed", one)] : [];
    case "cancelled":
      return one ? [yield* planEvent("cancelled", one)] : [];
    case "ended":
      return one
        ? [yield* planEvent("ended", one, { removed: yield* describeRecords(news.removed) })]
        : [];
    default:
      return [];
  }
});

const renewalNotices = new Set<News["_tag"]>([
  "charge_soon",
  "to_pay",
  "payment_failed",
  "starts_later",
  "on_a_break",
]);

/** Tells the buyer, in the language in which they bought it. */
const sendEmail = Effect.fnUntraced(
  function* ({ id, news, payment, one, document }: Subject) {
    const { definition } = (yield* Call).release;
    const subject = payment ?? one;
    const to = ("to" in news ? news.to : null) ?? subject?.buyerEmail;
    if (!subject || !to) return;
    const { tell } = yield* Email;
    const reader = yield* readerFor(subject.language);
    const attachments = document?.file ? [document.file] : [];
    const sending = {
      to,
      reader,
      once: `payments:${id}`,
      secret: false,
      attachments,
    } as const;
    const { title, currency } = subject;
    const money = (minorUnits: number) => ({ minorUnits, currency });
    const on = (day: number) => ({ day, timeZone: definition.timeZone });
    const manage = one ? yield* manageUrl(one) : null;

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
    if (collection === "held" && renewalNotices.has(news._tag)) return;
    switch (news._tag) {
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
        if (news.mistaken) {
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
        if (news.amount === 0) return;
        return yield* tell(
          news.disputed
            ? disputedEmail
            : (yield* wasTakenByHand(payment))
              ? backByHandEmail
              : backEmail,
          { title, amount: money(news.amount), document, about: yield* aboutOrder("refund") },
          sending,
        );
      case "came_too_late":
        return yield* tell(lateEmail, { title, amount: money(news.amount), document }, sending);
      case "payment_failed": {
        const now = yield* Clock.currentTimeMillis;
        if (one && news.due !== undefined) {
          const ends = graceEnds(one);
          if (collection !== "provider" || one.paidUntil !== news.due || now >= ends) return;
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
        if (news._tag === "bill_due" && payment.dueOn !== today) return;
        const amount = money(payment.amount);
        return yield* tell(
          news._tag === "asked" ? billEmail : billDueEmail,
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
        const correction = yield* findCorrection(news.correction);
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
