import { Jobs } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const What = Schema.Literals(["attempt", "subscription", "refund", "news", "notice"]);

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
