import {
  CloudflareError,
  DefinitionRefused,
  NoAnswer,
  NoHistory,
  RestoreRefused,
  StaffScopeUnsupported,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** What was asked for can't be done. The reason is for the person who asked, and says what to do. */
export class ProjectRefused extends Schema.TaggedError<
  ProjectRefused,
  { readonly brand: unique symbol }
>("@repo/cloud-projects/ProjectRefused")("ProjectRefused", {
  reason: Schema.String,
  /** The new version of the site was there, and didn't work. */
  isTried: Schema.optionalKey(Schema.Literal(true)),
}) {
  override get message() {
    return this.reason;
  }
}

/** This passes by itself, as a rule. The same call goes on from here in a minute. */
export class Later extends Schema.TaggedError<Later, { readonly brand: unique symbol }>(
  "@repo/cloud-projects/Later",
)("Later", { reason: Schema.String, isTried: Schema.optionalKey(Schema.Literal(true)) }) {
  override get message() {
    return this.reason;
  }
}

export type Outcome<Found = unknown> =
  | ({ readonly status: "done" } & Found)
  /** This passes by itself, as a rule. Ask for the same again in a minute, and count how often. */
  | { readonly status: "later"; readonly reason: string; readonly isTried?: true }
  /** The request failed. `reason` tells the caller what happened and how to recover. */
  | { readonly status: "refused"; readonly reason: string; readonly isTried?: true };
// With `isTried`, a new version of the site or its Runtime ran and failed. Without it, whatever is
// wrong was there before.

export const isRefusal = (error: { readonly message: string }) =>
  error instanceof ProjectRefused ||
  error instanceof DefinitionRefused ||
  error instanceof StaffScopeUnsupported ||
  error instanceof RestoreRefused ||
  error instanceof NoHistory;

const isPassing = (error: { readonly message: string }) =>
  error instanceof Later ||
  error instanceof NoAnswer ||
  // It didn't answer, had enough, or had a problem of its own.
  (error instanceof CloudflareError &&
    (error.status === 0 || error.status === 429 || error.status >= 500));

const isTried = (error: { readonly message: string }) =>
  error instanceof NoAnswer ||
  error instanceof DefinitionRefused ||
  ((error instanceof ProjectRefused || error instanceof Later) && error.isTried === true);

/** Puts the answer in the form that every call has. What is left fails, and only we can mend it. */
export const outcomeOf = <Found extends object, E extends { readonly message: string }, R>(
  work: Effect.Effect<Found, E, R>,
) =>
  work.pipe(
    Effect.map((found): Outcome<Found> => ({ status: "done", ...found })),
    Effect.catchIf(
      (error) => isRefusal(error) || isPassing(error),
      (error) =>
        Effect.succeed<Outcome<Found>>({
          status: isPassing(error) ? "later" : "refused",
          reason: error.message,
          ...(isTried(error) && { isTried: true }),
        }),
    ),
  );
