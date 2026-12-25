import { CloudflareError } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** What was asked for can't be done. The reason is for the person who asked, and says what to do. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>(
  "@repo/cloud-projects/Refused",
)("Refused", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

/** Nothing is wrong. The same call goes on from here in a minute. */
export class Later extends Schema.TaggedError<Later, { readonly brand: unique symbol }>(
  "@repo/cloud-projects/Later",
)("Later", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

export type Outcome<Found = unknown> =
  | ({ readonly status: "done" } & Found)
  /** Nothing is wrong. Ask for the same again in a minute. */
  | { readonly status: "later"; readonly reason: string }
  /** It can't be done, and nothing changed for visitors. `reason` is for whoever asked. */
  | { readonly status: "refused"; readonly reason: string };

/** Such as `Refused` and `Later`, and those of a deployment that `@repo/deploy` knows. */
const refusals = ["Refused", "DefinitionRefused", "SecretsMissing"];
const passing = ["Later", "NoAnswer"];

/** Cloudflare didn't answer, had enough, or had a problem of its own. */
const isPassing = (error: { readonly _tag: string }) =>
  passing.includes(error._tag) ||
  (error instanceof CloudflareError &&
    (error.status === 0 || error.status === 429 || error.status >= 500));

/** Puts the answer in the form that every call has. What is left fails, and only we can mend it. */
export const outcomeOf = <
  Found extends object,
  E extends { readonly _tag: string; readonly message: string },
  R,
>(
  work: Effect.Effect<Found, E, R>,
) =>
  work.pipe(
    Effect.map((found): Outcome<Found> => ({ status: "done", ...found })),
    Effect.catchIf(
      (error) => refusals.includes(error._tag) || isPassing(error),
      (error) =>
        Effect.succeed<Outcome<Found>>({
          status: isPassing(error) ? "later" : "refused",
          reason: error.message,
        }),
    ),
  );
