import { records } from "@repo/data/contract";
import { day } from "@repo/definition/time";
import { ask, Call, isOneOf, Jobs, rowsOf, transaction, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { recordFor } from "../books/rows.ts";
import {
  doAt,
  documentJob,
  newsJob,
  noticeJob,
  remindJob,
  renewJob,
  scheduleJob,
  sendRefundJob,
  settleJob,
} from "../jobs.ts";
import { Method } from "../provider/values.ts";
import { Providers } from "../providers.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { remindsBefore } from "../rules/renewals.ts";
import { freePlaces } from "../settling/places.ts";

/** An open payment that nobody came back to. One for a record stays for as long as the record. */
const forgetOpenAfter = 90 * day;
const forgetNewsAfter = 60 * day;
const retryDocumentsAfter = 7 * day;
const atOnce = 200;

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));
const readMethods = rowsOf(
  Schema.Struct({ method: Schema.String, card: Schema.fromJsonString(Method) }),
);

/**
 * Saves a job for everything that is due. Whatever is saved has its own jobs, so this only finds what a
 * crash, a restored backup or a deleted record left behind.
 */
export const sweep = Effect.gen(function* () {
  const { sql } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const due = [
    [settleJob, sql`SELECT id FROM payments_attempts WHERE look_at <= ${now} LIMIT ${atOnce}`],
    [
      scheduleJob,
      sql`SELECT id FROM payments_subscriptions WHERE schedule_check <= ${now} LIMIT ${atOnce}`,
    ],
    [renewJob, sql`SELECT id FROM payments_subscriptions WHERE next_at <= ${now} LIMIT ${atOnce}`],
    [sendRefundJob, sql`SELECT id FROM payments_refunds WHERE look_at <= ${now} LIMIT ${atOnce}`],
    [remindJob, sql`SELECT id FROM payments WHERE remind_at <= ${now} LIMIT ${atOnce}`],
    [newsJob, sql`SELECT id FROM payments_news WHERE told_at IS NULL LIMIT ${atOnce}`],
    [
      noticeJob,
      sql`SELECT id FROM payments_notices WHERE arrived_at < ${now - day} LIMIT ${atOnce}`,
    ],
  ] as const;
  for (const [what, found] of due) {
    yield* transaction(
      Effect.flatMap(
        readIds(found),
        Effect.forEach(({ id }) => doAt(what, id), { discard: true }),
      ),
    );
  }
  yield* closeForgotten;
  yield* cancelUnpaid;
  yield* lookAtMoved;
  yield* forgetCards;
  yield* forgetNews;
});

/** An invoice or credit note that failed is made from its news, so that stays as long as the job does. */
const forgetNews = Effect.gen(function* () {
  const { sql } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const missing = yield* (yield* Jobs).outstanding(documentJob);
  // A failed job goes after 30 days without a try, and then nobody would know of the document.
  for (const { key, failedAt } of missing)
    if (failedAt !== null && failedAt < now - retryDocumentsAfter) yield* doAt(documentJob, key);
  yield* sql`DELETE FROM payments_news WHERE told_at < ${now - forgetNewsAfter}
    AND NOT ${isOneOf(
      sql,
      "id",
      missing.map(({ key }) => key),
    )}`;
}).pipe(transaction);

const closeForgotten = Effect.gen(function* () {
  const { sql, payments, watched } = yield* Books;
  const latest = (yield* Clock.currentTimeMillis) - forgetOpenAfter;
  const old = yield* payments.find(sql`state = 'open' AND for_id IS NULL AND bill IS NULL
    AND subscription_id IS NULL AND created_at < ${latest}
    AND id NOT IN (SELECT payment_id FROM payments_attempts
      WHERE ${watched} AND payment_id IS NOT NULL)`);
  for (const payment of old.slice(0, atOnce)) {
    yield* payments.close(payment.id, "forgotten");
    yield* freePlaces(payment);
  }
}).pipe(transaction);

/**
 * What somebody owes again and never paid goes after its time, as an order does. It stays for staff if
 * other money came for it.
 */
const cancelUnpaid = Effect.gen(function* () {
  const { sql, payments, watched } = yield* Books;
  const late = yield* payments.find(sql`state = 'open' AND for_id IS NOT NULL
    AND held_until < ${yield* Clock.currentTimeMillis}
    AND NOT EXISTS (SELECT 1 FROM payments o WHERE o.for_collection = payments.for_collection
      AND o.for_id = payments.for_id AND o.state IN ('processing', 'paid') AND o.refunded < o.amount)
    AND id NOT IN (SELECT payment_id FROM payments_attempts
      WHERE ${watched} AND payment_id IS NOT NULL)`);
  for (const payment of late.slice(0, atOnce)) {
    const record = recordFor(payment);
    // Its bill closes with it.
    if (record) yield* ask(records, "remove", { records: [record] });
  }
}).pipe(transaction);

/**
 * Buyers whose card is with another merchant account than the site's own now pay by link. They get it
 * some days ahead, so these subscriptions are due earlier than they were.
 */
const lookAtMoved = Effect.gen(function* () {
  const { payments } = (yield* Call).release.definition;
  for (const [currency, name] of Object.entries(payments?.currencies ?? {})) {
    const provider = yield* Effect.option((yield* Providers).get(name));
    if (provider._tag === "None") continue;
    const { sql, subscriptions } = yield* Books;
    const moved = yield* subscriptions.find(sql`state = 'active' AND renews = 1
      AND schedule_zone IS NULL AND method IS NOT NULL AND replaced_by IS NULL AND currency = ${currency} AND reminders = 0
      AND (provider <> ${name} OR account <> ${provider.value.account})
      AND next_at > paid_until - ${remindsBefore}`);
    for (const one of moved.slice(0, atOnce)) yield* transaction(saveSubscription(one.id, {}));
  }
});

/** A provider keeps a card only while something renews with it. */
const forgetCards = Effect.gen(function* () {
  const { payments } = (yield* Call).release.definition;
  const { sql, subscriptions } = yield* Books;
  for (const name of new Set(Object.values(payments?.currencies ?? {}))) {
    const available = yield* (yield* Providers).get(name).pipe(Effect.result);
    if (available._tag === "Failure") {
      yield* log.warning("Could not check unused cards", available.failure);
      continue;
    }
    const provider = available.success;
    const unused = yield* readMethods(sql`SELECT method, method AS card FROM payments_cards c
      WHERE provider = ${name} AND account = ${provider.account}
        AND NOT EXISTS (SELECT 1 FROM payments_subscriptions s
          WHERE s.method = c.method AND s.provider = c.provider AND s.account = c.account
            AND (s.schedule_check IS NOT NULL OR (s.state IN ('active', 'waiting')
              AND (s.times IS NULL OR s.times_paid < s.times))))
      LIMIT ${atOnce}`);
    for (const { method, card } of unused) {
      const forgotten = yield* provider.forget(card).pipe(Effect.result);
      if (forgotten._tag === "Failure") {
        yield* log.warning("A provider still keeps a card that nothing needs", forgotten.failure);
        continue;
      }
      yield* transaction(
        Effect.gen(function* () {
          yield* subscriptions.updateAll(
            sql`method = ${method} AND provider = ${name} AND account = ${provider.account}`,
            {
              method: null,
              approvedBy: null,
            },
          );
          yield* sql`DELETE FROM payments_cards WHERE method = ${method} AND provider = ${name}
            AND account = ${provider.account}`;
        }),
      );
    }
  }
});
