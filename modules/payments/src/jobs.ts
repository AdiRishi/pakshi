import { minute } from "@repo/definition/values";
import { job } from "@repo/module/contract";
import { Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const id = { id: Schema.String };

/** Each does what is due for one thing. Doing it twice, or too early, changes nothing. */
export const settleJob = job("payments.settle", id);
export const scheduleJob = job("payments.schedule", id);
export const renewJob = job("payments.renew", id);
export const sendRefundJob = job("payments.send_refund", id);
/** Compares what went back for one attempt with the books. */
export const takenBackJob = job("payments.compare_taken_back", id);
export const newsJob = job("payments.send_news", id);
/** Opens a notice of a provider that nobody could open yet. */
export const noticeJob = job("payments.read_notice", id);
/** Issues a document that failed when its news went out. */
export const documentJob = job("payments.issue_document", id);
/** Tells the buyer on its last day that a bill is still open. */
export const remindJob = job("payments.remind", id);
/** Sends the buyer a document that came after its receipt. */
export const lateDocumentJob = job("payments.send_late_document", id);

/** Compares the books with those of the providers. `tries` counts the times when one was silent. */
export const compareJob = job("payments.compare", { tries: Schema.optionalKey(Schema.Int) });

/** Finds everything that is due, also what a crash or a restored backup left behind. */
export const sweepJob = job("payments.sweep", {});

/**
 * Saves the job that looks at something, in the transaction that makes it necessary. A thing has one
 * such job, so a later time replaces an earlier one.
 */
export const doAt = Effect.fnUntraced(function* (
  what: typeof settleJob,
  one: string,
  at: number | null = null,
) {
  const isLater = at !== null && at > (yield* Clock.currentTimeMillis);
  const jobs = yield* Jobs;
  const statement = yield* jobs.save(
    what,
    { id: one },
    { key: one, ...(isLater && { at: new Date(at) }) },
  );
  yield* statement;
});

export const sweepSoon = Effect.gen(function* () {
  const jobs = yield* Jobs;
  const statement = yield* jobs.save(sweepJob, {}, { key: "soon" });
  yield* statement;
});

/** Has the books compared once this is saved. */
export const compareSoon = Effect.gen(function* () {
  const jobs = yield* Jobs;
  const statement = yield* jobs.save(compareJob, {}, { key: "soon" });
  yield* statement;
});

/** Until the next night, which compares them in any case. */
const mostTries = 24;

/** Has them compared again, because a provider didn't answer: in ten minutes, and then every hour. */
export const compareAgain = Effect.fnUntraced(function* (tries: number) {
  if (tries >= mostTries) return;
  const at = (yield* Clock.currentTimeMillis) + (tries === 0 ? 10 : 60) * minute;
  const jobs = yield* Jobs;
  const statement = yield* jobs.save(
    compareJob,
    { tries: tries + 1 },
    { key: "soon", at: new Date(at) },
  );
  yield* statement;
});
