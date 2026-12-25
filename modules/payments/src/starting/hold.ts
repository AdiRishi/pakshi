import { Records } from "@repo/data";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { Providers } from "../providers.ts";
import type { Sale } from "../rules/purchase.ts";
import { close, holderOf } from "../settling/settle.ts";
import type { KnownBuyer } from "./buyer.ts";

/** Longer than a page at a provider stays open, so that a place never goes while somebody pays. */
const holdFor = 40 * 60_000;

/**
 * Closes the pages of providers that are open for a payment, before its terms change. `true` if the
 * buyer was faster, so that the payment counts as it was.
 */
export const closePages = Effect.fnUntraced(function* ({ id }: Payment) {
  const books = yield* Books;
  const attempts = yield* books.attempts(
    books.sql`payment_id = ${id} AND look_at IS NOT NULL AND state <> 'late'`,
  );
  let isPaid = false;
  for (const attempt of attempts) {
    const outcome = yield* (yield* Providers).get(attempt.provider).pipe(
      Effect.flatMap((provider) => close(books, provider, attempt)),
      Effect.catchTag("ProviderUnclear", () => Effect.succeed("unknown" as const)),
    );
    isPaid ||= outcome === "paid" || outcome === "processing";
  }
  return isPaid;
});

/** Keeps the places of what it creates while they pay. */
export const hold = Effect.fnUntraced(function* (
  payment: Payment,
  sale: Sale,
  known: Payment | null,
  now: number,
) {
  if (!sale.creates.length) return [];
  const { sql } = yield* Books;
  const records = yield* Records;
  const until = new Date(now + holdFor);
  const by = holderOf(payment);
  const held = sql<object>`UPDATE payments SET held_until = ${until.getTime()}
    WHERE id = ${payment.id}`;
  if (known && (yield* Call).files.length === 0)
    return [held, ...(yield* records.keep(known.creates, { until, by }))];
  const collections = (yield* Call).release.definition.collections;
  const made = sale.creates.map((record, index) => ({
    ...record,
    id: payment.creates[index]?.id ?? record.id,
    accountId: collections[record.collection]?.owned ? payment.accountId : null,
    paymentId: payment.id,
  }));
  return [held, ...(yield* records.hold(made, { until, by }))];
});

/** Closes other payments of this buyer that hold places in the same collections. */
export const releaseOthers = Effect.fnUntraced(function* (payment: Payment, buyer: KnownBuyer) {
  const books = yield* Books;
  const { sql, batch, unchanged, update } = books;
  const records = yield* Records;
  const { accountId, guest } = buyer;
  const others = (yield* books.payments(sql`state = 'open' AND id <> ${payment.id}
    AND (account_id = ${accountId} OR guest = ${guest}) AND held_until > ${books.now}`)).filter(
    ({ creates }) =>
      creates.some(({ collection }) =>
        payment.creates.some((record) => record.collection === collection),
      ),
  );
  for (const other of others) {
    if (yield* closePages(other)) continue;
    const latest = yield* books.payment(other.id);
    if (latest?.state !== "open") continue;
    yield* batch([
      unchanged("payments", latest),
      update("payments", other.id, {
        state: "closed",
        closedBecause: "started_another",
        heldUntil: null,
      }),
      ...(yield* records.release(other.creates)),
    ]);
  }
  return others.length > 0;
});
