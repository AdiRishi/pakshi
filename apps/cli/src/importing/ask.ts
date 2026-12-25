import { StaffCallFailed, StaffRefusal } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

export class ImportRefused extends Schema.TaggedError<
  ImportRefused,
  { readonly brand: unique symbol }
>("@pakshi/cli/ImportRefused")("ImportRefused", {
  message: Schema.String,
  /** Staff have changed the entry since the command looked. */
  isStaffs: Schema.Boolean,
}) {}

export class ImportStopped extends Schema.TaggedError<
  ImportStopped,
  { readonly brand: unique symbol }
>("@pakshi/cli/ImportStopped")("ImportStopped", { reason: Schema.String }) {
  override get message() {
    return `${this.reason} What was imported before that stays. Run the same command again, and it goes on with the rest.`;
  }
}

/** Asks the Runtime, and again if the connection breaks. Every call of an import can be repeated. */
export const ask = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({
    try: call,
    catch: (error) =>
      error instanceof StaffRefusal
        ? new ImportRefused({ message: error.message, isStaffs: error.code === "condition" })
        : new ImportStopped({
            reason: error instanceof StaffCallFailed ? error.message : String(error),
          }),
  }).pipe(
    Effect.retry({
      while: ({ _tag }) => _tag === "ImportStopped",
      times: 4,
      schedule: Schedule.exponential("500 millis"),
    }),
  );
