import {
  CloudflareError,
  DefinitionRefused,
  NoAnswer,
  NoHistory,
  PermissionMissing,
  RestoreRefused,
  RuntimeFailed,
  SignInNeeded,
  StaffScopeUnsupported,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Platform } from "./platform.ts";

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

/** Nobody but the operator can change this, so it fails the call. */
export class PlatformFailed extends Schema.TaggedError<
  PlatformFailed,
  { readonly brand: unique symbol }
>("@repo/cloud-projects/PlatformFailed")("PlatformFailed", { reason: Schema.String }) {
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

export const tokenProblems = ["PermissionMissing", "SignInNeeded"] as const;
type TokenProblem = PermissionMissing | SignInNeeded;
/**
 * The operator gave the engine its token, so nobody can help with a sign-in of their own. Without
 * its name, the command would replace the token of the default installation.
 */
export const askForToken = (error: TokenProblem) =>
  Effect.map(Platform, ({ prefix }) => {
    const why =
      error instanceof SignInNeeded
        ? "Cloudflare no longer accepts the Engine's token."
        : `The Engine's Cloudflare token isn't allowed to ${error.doing}, because it has no permission "${error.permission}".`;
    return `${why} An administrator has to replace it with \`npx @pakshi/cli host token --name ${prefix}\`.`;
  });
/** For what only reads, so that whoever asked hears why there is no answer. */
export const refuseForToken = (error: TokenProblem) =>
  Effect.flatMap(askForToken(error), (reason) => Effect.fail(new ProjectRefused({ reason })));

/**
 * `@repo/deploy` words these errors for somebody at a terminal who owns the Cloudflare account. Here
 * the Cloud site asks again by itself or says when to, and only the operator can open the account.
 */
const reasonOf = (error: { readonly message: string }) => {
  if (error instanceof NoAnswer)
    return `${error.who} didn't answer as it should. The last answer was ${error.last}.`;
  if (error instanceof CloudflareError)
    return error.status === 0
      ? `Cloudflare didn't answer when asked to ${error.doing}.`
      : `Cloudflare didn't ${error.doing}: ${error.detail}`;
  return error.message;
};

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
          reason: reasonOf(error),
          ...(isTried(error) && { isTried: true }),
        }),
    ),
    // Only the message of an error reaches the Cloud site, which shows it to administrators.
    Effect.catch(
      Effect.fnUntraced(function* (error) {
        if (error instanceof PermissionMissing || error instanceof SignInNeeded)
          return yield* new PlatformFailed({ reason: yield* askForToken(error) });
        if (error instanceof RuntimeFailed)
          return yield* new PlatformFailed({
            reason: `Pakshi's Runtime failed to ${error.doing}: ${error.detail}`,
          });
        return yield* Effect.fail(error);
      }),
    ),
  );
