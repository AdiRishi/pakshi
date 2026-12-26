import { call } from "@repo/module/contract";
import { Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const What = Schema.Literals([
  "attempt",
  "subscription",
  "refund",
  "taken_back",
  "news",
  "notice",
  "document",
  "late_document",
]);

/** Does what is due for one thing. Doing it twice, or too early, changes nothing. */
export const actJob = call("payments.act", {
  input: { what: What, id: Schema.String },
  output: Schema.Void,
});

/**
 * Saves the job that looks at something, for the batch that makes it necessary. A thing has one such
 * job, so a later time replaces an earlier one.
 */
export const actAt = Effect.fnUntraced(function* (
  what: typeof What.Type,
  id: string,
  at: number | null = null,
) {
  const isLater = at !== null && at > (yield* Clock.currentTimeMillis);
  return yield* (yield* Jobs).save(
    actJob,
    { what, id },
    { key: `${what}:${id}`, ...(isLater && { at: new Date(at) }) },
  );
});

/** Compares the books with those of the providers. */
export const compareJob = call("payments.compare", { input: {}, output: Schema.Void });

/** Finds everything that is due, also what a crash or a restored backup left behind. */
export const sweepJob = call("payments.sweep", { input: {}, output: Schema.Void });
