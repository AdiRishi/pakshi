import { Records } from "@repo/data";
import { Call, type Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Payment } from "../books/rows.ts";
import { Providers } from "../providers.ts";
import { isTheirs, type Sale } from "../rules/purchase.ts";
import { holderOf } from "../settling/places.ts";
import { close } from "../settling/settle.ts";
import type { KnownBuyer } from "./buyer.ts";

/** Longer than a page at a provider stays open, so that a place never goes while somebody pays. */
export const holdFor = 40 * 60_000;

/**
 * Closes the pages of providers that are open for a payment, before its terms change. `true` if the
 * buyer was faster, so that the payment counts as it was.
 */
export const closePages = Effect.fnUntraced(function* ({ id }: Payment) {
  const { sql, attempts, payable } = yield* Books;
  let isPaid = false;
  for (const attempt of yield* attempts.find(sql`payment_id = ${id} AND ${payable}`)) {
    const outcome = yield* (yield* Providers).get(attempt.provider).pipe(
      Effect.flatMap((provider) => close(provider, attempt)),
      Effect.catchTag("ProviderUnclear", () => Effect.succeed("unknown" as const)),
    );
    isPaid ||= outcome === "paid" || outcome === "processing";
  }
  return isPaid;
});

/** What a module saves about its goods in the batch that opens or changes their payment. */
export type SaveGoods = (held: {
  readonly payment: string;
  readonly until: number;
}) => Effect.Effect<readonly Statement<object>[], Refusal | SqlError, Call>;

/** Keeps the places of what it creates while they pay, or the goods. */
export const hold = Effect.fnUntraced(function* (
  payment: Payment,
  sale: Sale,
  known: Payment | null,
  saveGoods: SaveGoods | null,
) {
  if (!sale.creates.length && !saveGoods) return [];
  const { payments } = yield* Books;
  const records = yield* Records;
  const until = new Date((yield* Clock.currentTimeMillis) + holdFor);
  const by = holderOf(payment);
  const held = payments.update(payment.id, { heldUntil: until.getTime() });
  if (saveGoods)
    return [held, ...(yield* saveGoods({ payment: payment.id, until: until.getTime() }))];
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
  const { sql, save, payments } = yield* Books;
  const records = yield* Records;
  const others = (yield* payments.find(sql`state = 'open' AND id <> ${payment.id}
    AND (account_id = ${buyer.accountId} OR guest = ${buyer.guest})
    AND held_until > ${yield* Clock.currentTimeMillis}`)).filter(
    (other) =>
      isTheirs(other, buyer) &&
      other.creates.some(({ collection }) =>
        payment.creates.some((record) => record.collection === collection),
      ),
  );
  for (const other of others) {
    if (yield* closePages(other)) continue;
    const latest = yield* payments.one(other.id);
    if (latest?.state !== "open") continue;
    yield* save(
      together(
        payments.change(latest, {
          state: "closed",
          closedBecause: "started_another",
          heldUntil: null,
        }),
        yield* records.release(other.creates),
      ),
    );
  }
  return others.length > 0;
});
