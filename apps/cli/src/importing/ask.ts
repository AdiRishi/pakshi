import { StaffCallFailed, StaffRefusal } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

export class ImportRefused extends Schema.TaggedError<
  ImportRefused,
  { readonly brand: unique symbol }
>("@pakshi/cli/ImportRefused")("ImportRefused", {
  message: Schema.String,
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
        ? new ImportRefused({ message: error.message })
        : new ImportStopped({
            reason: error instanceof StaffCallFailed ? error.message : String(error),
          }),
  }).pipe(
    Effect.retry({
      while: ({ _tag }) => _tag === "ImportStopped",
      // Half a minute in all. D1 looks at ten seconds when it says that it has too much to do.
      times: 6,
      schedule: Schedule.exponential("500 millis"),
    }),
  );
