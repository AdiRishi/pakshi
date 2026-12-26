import { isAPIError } from "better-auth/api";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Better Auth said no, for a reason that the person can do something about. */
export class AuthRefused extends Schema.TaggedError<AuthRefused, { readonly brand: unique symbol }>(
  "@repo/better-auth/AuthRefused",
)("AuthRefused", {
  /** Better Auth's own, such as "INVALID_CODE". */
  code: Schema.String,
}) {}

/** Better Auth itself failed. Nobody who asks can do anything about it. */
class AuthFailed extends Schema.TaggedError<AuthFailed, { readonly brand: unique symbol }>(
  "@repo/better-auth/AuthFailed",
)("AuthFailed", { cause: Schema.Defect() }) {}

/** Asks Better Auth something, and tells what it refuses from what broke. */
export const askAuth = <Answer>(question: () => Promise<Answer>) =>
  Effect.tryPromise({
    try: question,
    catch: (error) =>
      isAPIError(error) && error.statusCode < 500
        ? new AuthRefused({ code: error.body?.code ?? "" })
        : new AuthFailed({ cause: error }),
  }).pipe(Effect.catchTag("AuthFailed", Effect.die));
