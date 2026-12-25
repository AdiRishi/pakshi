import { Records } from "@repo/data";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { again, Books } from "../books/books.ts";
import { Method } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { Providers } from "../providers.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { remindsBefore } from "../rules/renewals.ts";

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
  const { sql, batch, now } = yield* Books;
  const due = {
    attempt: sql<Named>`SELECT id FROM payments_attempts WHERE look_at <= ${now} LIMIT ${atOnce}`,
    subscription: sql<Named>`SELECT id FROM payments_subscriptions WHERE next_at <= ${now}
      LIMIT ${atOnce}`,
    refund: sql<Named>`SELECT id FROM payments_refunds WHERE look_at <= ${now} LIMIT ${atOnce}`,
    news: sql<Named>`SELECT id FROM payments_news WHERE told_at IS NULL LIMIT ${atOnce}`,
    notice: sql<Named>`SELECT id FROM payments_notices WHERE arrived_at < ${now - day} LIMIT ${atOnce}`,
  } as const;
  for (const what of ["attempt", "subscription", "refund", "news", "notice"] as const) {
    const rows = yield* due[what];
    const jobs: Statement<object>[] = [];
    for (const { id } of rows) jobs.push(yield* actAt(what, id));
    if (jobs.length) yield* batch(jobs);
  }
  yield* closeForgotten;
  yield* lookAtMoved;
  yield* forgetCards;
  yield* sql`DELETE FROM payments_news WHERE told_at < ${now - forgetNewsAfter}`;
});

const closeForgotten = Effect.gen(function* () {
  const books = yield* Books;
  const { sql, now } = books;
  const old = yield* books.payments(sql`state = 'open' AND for_id IS NULL
    AND subscription_id IS NULL AND created_at < ${now - forgetOpenAfter}
    AND id NOT IN (SELECT payment_id FROM payments_attempts
      WHERE look_at IS NOT NULL AND payment_id IS NOT NULL)`);
  const records = yield* Records;
  for (const payment of old.slice(0, atOnce))
    yield* again(
      Effect.gen(function* () {
        yield* books.batch([
          books.unchanged("payments", payment),
          books.update("payments", payment.id, { state: "closed", closedBecause: "forgotten" }),
          ...(yield* records
            .release(payment.creates)
            .pipe(Effect.catchTag("Refusal", () => Effect.succeed([])))),
        ]);
      }),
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
    const books = yield* Books;
    const { sql, batch, unchanged } = books;
    const moved = yield* books.subscriptions(sql`state = 'active' AND renews = 1
      AND method IS NOT NULL AND replaced_by IS NULL AND currency = ${currency} AND reminders = 0
      AND (provider <> ${name} OR account <> ${provider.value.account})
      AND next_at > paid_until - ${remindsBefore}`);
    for (const one of moved.slice(0, atOnce))
      yield* batch([
        unchanged("payments_subscriptions", one),
        ...(yield* saveSubscription(books, one, {})),
      ]);
  }
});

const readMethod = (text: string) =>
  Effect.orDie(Schema.decodeEffect(Schema.fromJsonString(Method))(text));

/** A provider keeps a card only while something renews with it. */
const forgetCards = Effect.gen(function* () {
  const { payments } = (yield* Call).release.definition;
  const { sql, batch } = yield* Books;
  for (const name of new Set(Object.values(payments?.currencies ?? {}))) {
    const provider = yield* (yield* Providers).get(name);
    const unused = yield* sql<{ method: string }>`SELECT method FROM payments_cards c
      WHERE provider = ${name} AND account = ${provider.account}
        AND NOT EXISTS (SELECT 1 FROM payments_subscriptions s
          WHERE s.method = c.method AND s.state IN ('active', 'waiting'))
      LIMIT ${atOnce}`;
    for (const { method } of unused) {
      yield* provider.forget(yield* readMethod(method));
      yield* batch([
        sql`UPDATE payments_subscriptions SET method = NULL WHERE method = ${method}`,
        sql`DELETE FROM payments_cards WHERE method = ${method} AND provider = ${name}
          AND account = ${provider.account}`,
      ]);
    }
  }
}).pipe(
  // It tries again in an hour.
  Effect.catchTag("ProviderUnclear", (error) =>
    Effect.logWarning("A provider still keeps a card that nothing needs", error),
  ),
);
