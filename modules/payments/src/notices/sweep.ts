import { Call, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { doAt, newsJob, noticeJob, renewJob, sendRefundJob, settleJob } from "../jobs.ts";
import { Method } from "../provider/values.ts";
import { Providers } from "../providers.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { remindsBefore } from "../rules/renewals.ts";
import { freePlaces } from "../settling/places.ts";

const minute = 60_000;
const day = 24 * 60 * minute;
/** An open payment that nobody came back to. One for a record stays for as long as the record. */
const forgetOpenAfter = 90 * day;
const forgetNewsAfter = 60 * day;
const atOnce = 200;

interface Named {
  readonly id: string;
}

/**
 * Saves a job for everything that is due. Each batch saves its own jobs, so this only finds what a
 * crash, a restored backup or a deleted record left behind.
 */
export const sweep = Effect.gen(function* () {
  const { sql, save } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const due = [
    [
      settleJob,
      sql<Named>`SELECT id FROM payments_attempts WHERE look_at <= ${now} LIMIT ${atOnce}`,
    ],
    [
      renewJob,
      sql<Named>`SELECT id FROM payments_subscriptions WHERE next_at <= ${now} LIMIT ${atOnce}`,
    ],
    [
      sendRefundJob,
      sql<Named>`SELECT id FROM payments_refunds WHERE look_at <= ${now} LIMIT ${atOnce}`,
    ],
    [newsJob, sql<Named>`SELECT id FROM payments_news WHERE told_at IS NULL LIMIT ${atOnce}`],
    [
      noticeJob,
      sql<Named>`SELECT id FROM payments_notices WHERE arrived_at < ${now - day} LIMIT ${atOnce}`,
    ],
  ] as const;
  for (const [what, found] of due) {
    const rows = yield* found;
    yield* save(together(yield* Effect.forEach(rows, ({ id }) => doAt(what, id))));
  }
  yield* closeForgotten;
  yield* lookAtMoved;
  yield* forgetCards;
  yield* sql`DELETE FROM payments_news WHERE told_at < ${now - forgetNewsAfter}`;
});

const closeForgotten = Effect.gen(function* () {
  const { sql, save, payments, watched } = yield* Books;
  const latest = (yield* Clock.currentTimeMillis) - forgetOpenAfter;
  const old = yield* payments.find(sql`state = 'open' AND for_id IS NULL
    AND subscription_id IS NULL AND created_at < ${latest}
    AND id NOT IN (SELECT payment_id FROM payments_attempts
      WHERE ${watched} AND payment_id IS NOT NULL)`);
  for (const payment of old.slice(0, atOnce))
    yield* save(
      together(
        payments.change(payment, { state: "closed", closedBecause: "forgotten" }),
        yield* freePlaces(payment),
      ),
    ).pipe(
      // Somebody came back at this moment.
      Effect.catchTag("RuleBroken", () => Effect.void),
    );
});

/**
 * Buyers whose card is with another merchant account than the site's own now pay by link. They get it
 * some days ahead, so these subscriptions are due earlier than they were.
 */
const lookAtMoved = Effect.gen(function* () {
  const { payments } = (yield* Call).release.definition;
  for (const [currency, name] of Object.entries(payments?.currencies ?? {})) {
    const provider = yield* Effect.option((yield* Providers).get(name));
    if (provider._tag === "None") continue;
    const { sql, save, subscriptions } = yield* Books;
    const moved = yield* subscriptions.find(sql`state = 'active' AND renews = 1
      AND method IS NOT NULL AND replaced_by IS NULL AND currency = ${currency} AND reminders = 0
      AND (provider <> ${name} OR account <> ${provider.value.account})
      AND next_at > paid_until - ${remindsBefore}`);
    for (const one of moved.slice(0, atOnce))
      yield* Effect.flatMap(saveSubscription(one, {}), save);
  }
});

const readMethod = (text: string) =>
  Effect.orDie(Schema.decodeEffect(Schema.fromJsonString(Method))(text));

/** A provider keeps a card only while something renews with it. */
const forgetCards = Effect.gen(function* () {
  const { payments } = (yield* Call).release.definition;
  const { sql, save } = yield* Books;
  for (const name of new Set(Object.values(payments?.currencies ?? {}))) {
    const provider = yield* (yield* Providers).get(name);
    const unused = yield* sql<{ method: string }>`SELECT method FROM payments_cards c
      WHERE provider = ${name} AND account = ${provider.account}
        AND NOT EXISTS (SELECT 1 FROM payments_subscriptions s
          WHERE s.method = c.method AND s.state IN ('active', 'waiting'))
      LIMIT ${atOnce}`;
    for (const { method } of unused) {
      yield* provider.forget(yield* readMethod(method));
      yield* save(
        together(
          sql`UPDATE payments_subscriptions SET method = NULL WHERE method = ${method}`,
          sql`DELETE FROM payments_cards WHERE method = ${method} AND provider = ${name}
          AND account = ${provider.account}`,
        ),
      );
    }
  }
}).pipe(
  // It tries again in an hour.
  Effect.catchTag("ProviderUnclear", (error) =>
    log.warning("A provider still keeps a card that nothing needs", error),
  ),
);
