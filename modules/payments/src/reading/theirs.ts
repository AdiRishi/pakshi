import { Records } from "@repo/data";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { isTheirs } from "../rules/purchase.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { currentPerson } from "../starting/people.ts";

/** Whether a payment or a subscription belongs to whoever asks. The business may see all of them. */
export const mayAsk = Effect.gen(function* () {
  const { visitor, extension } = yield* Call;
  const accountId = (yield* currentPerson)?.id ?? null;
  return (row: Pick<Payment, "accountId" | "guest" | "extension">) =>
    row.extension === extension &&
    (visitor === null || isTheirs(row, { accountId, guest: visitor.guest }));
});

/**
 * Whether whoever asks may read a payment: it is theirs, or it is somebody else's and they paid it, so
 * that the page after it can thank them.
 */
export const mayRead = Effect.fnUntraced(function* (payment: Payment) {
  if ((yield* mayAsk)(payment)) return true;
  const { visitor, extension } = yield* Call;
  if (visitor === null || payment.extension !== extension) return false;
  const accountId = (yield* currentPerson)?.id ?? null;
  const { sql, attempts } = yield* Books;
  const paying = yield* attempts.find(sql`payment_id = ${payment.id}
    AND (state = 'processing' OR id = ${payment.paidBy})`);
  return paying.some(({ payer }) => payer && isTheirs(payer, { accountId, guest: visitor.guest }));
});

/** Whether whoever asks owns a record. A visitor owns none that belongs to no account. */
export const owns = Effect.fnUntraced(function* (record: RecordName) {
  if ((yield* Call).visitor === null) return true;
  const found = yield* (yield* Records).find(record);
  const accountId = (yield* currentPerson)?.id ?? null;
  return accountId !== null && found?.isOwned === true && found.accountId === accountId;
});

/**
 * Whether whoever asks may give a payment back, which cancels the records that it made. One of them can
 * belong to somebody else by now, and then only the business may.
 */
export const mayGiveBack = Effect.fnUntraced(function* (payment: Payment) {
  if (!(yield* mayAsk)(payment)) return false;
  if ((yield* Call).visitor === null) return true;
  const accountId = (yield* currentPerson)?.id ?? null;
  const records = yield* Records;
  const made = yield* Effect.forEach(payment.creates, records.find);
  return made.every(
    (one) => !one?.isOwned || one.accountId === null || one.accountId === accountId,
  );
});

/** Whether whoever asks may cancel a record: it is theirs, or belongs to nobody and they bought it. */
export const mayCancel = Effect.fnUntraced(function* (record: RecordName) {
  if (yield* owns(record)) return true;
  const { sql, payments } = yield* Books;
  if ((yield* (yield* Records).find(record))?.isOwned !== false) return false;
  const [bought] = yield* payments.find(sql`id IN (SELECT payment_id FROM payments_created
    WHERE collection = ${record.collection} AND record_id = ${record.id})`);
  return bought !== undefined && (yield* mayAsk)(bought);
});
