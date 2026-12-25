import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { HttpMethod } from "effect/http/HttpMethod";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { Credentials } from "./credentials.ts";
import {
  CloudflareError,
  type CloudflareFailure,
  PermissionMissing,
  SignInNeeded,
} from "./errors.ts";

const origin = "https://api.cloudflare.com/client/v4";

/** What the API token needs, in the words of Cloudflare's dashboard. */
export type Permission =
  | "Account Settings: Read"
  | "D1: Edit"
  | "Email Sending: Read"
  | "Queues: Edit"
  | "Vectorize: Edit"
  | "Workers R2 Storage: Edit"
  | "Workers Scripts: Edit"
  | "Zone: Read";

export interface ApiCall<A> {
  /** Completes the sentence "Cloudflare didn't ...". */
  readonly doing: string;
  readonly permission: Permission;
  readonly method: HttpMethod;
  readonly path: string;
  readonly query?: { readonly [name: string]: string | readonly string[] };
  readonly body?: Schema.Json | FormData;
  /** Uploads of assets have a token of their own. */
  readonly token?: Redacted.Redacted;
  readonly answer: Schema.Codec<A, unknown>;
}

const Problem = Schema.Struct({ code: Schema.Int, message: Schema.String });
const Envelope = Schema.fromJsonString(
  Schema.Struct({
    success: Schema.Boolean,
    errors: Schema.NullishOr(Schema.Array(Problem)),
    result: Schema.optionalKey(Schema.Unknown),
  }),
);

/** What Cloudflare says about a real token that may not do this. It uses 403 for other things too. */
const notAllowed = [9109, 10000, 10023];

function failureOf(
  { doing, permission }: Pick<ApiCall<never>, "doing" | "permission">,
  status: number,
  problems: readonly (typeof Problem.Type)[],
): CloudflareFailure {
  const codes = problems.map(({ code }) => code);
  if (status === 401)
    return new SignInNeeded({
      reason: `Cloudflare doesn't accept your sign-in to ${doing}. It has run out, or it has no permission "${permission}".`,
    });
  if (status === 403 && codes.every((code) => notAllowed.includes(code)))
    return new PermissionMissing({ doing, permission });
  const said = problems.map(({ message }) => message).join(" ") || `HTTP ${status}`;
  const detail = said.endsWith(".") ? said : `${said}.`;
  return new CloudflareError({ doing, status, codes, detail });
}

/** The only place that talks to Cloudflare's API. Its tries again are safe: see `ensure`. */
export class Cloudflare extends Context.Service<
  Cloudflare,
  { readonly call: <A>(request: ApiCall<A>) => Effect.Effect<A, CloudflareFailure> }
>()("@repo/deploy/Cloudflare") {
  static readonly layer = Layer.effect(
    Cloudflare,
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.timeout("60 seconds"),
        HttpClient.retryTransient({
          times: 5,
          schedule: Schedule.exponential("500 millis").pipe(
            Schedule.jittered,
            Schedule.while(HttpClient.retryAfterAtMost("1 minute")),
          ),
        }),
      );

      const call = Effect.fn("Cloudflare.call")(function* <A>(request: ApiCall<A>) {
        const { doing, method, path, query, body, answer } = request;
        const token = request.token ?? (yield* credentials.token);
        const base = HttpClientRequest.make(method)(origin + path).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.setUrlParams(query ?? {}),
        );
        const unanswered = (detail: string) =>
          new CloudflareError({ doing, status: 0, codes: [], detail });
        const { status, text } = yield* client
          .execute(
            body === undefined
              ? base
              : body instanceof FormData
                ? HttpClientRequest.bodyFormData(base, body)
                : HttpClientRequest.bodyJsonUnsafe(base, body),
          )
          .pipe(
            Effect.flatMap((response) =>
              Effect.map(response.text, (text) => ({ status: response.status, text })),
            ),
            Effect.mapError(({ message }) => unanswered(message)),
          );
        const unreadable = () =>
          new CloudflareError({
            doing,
            status,
            codes: [],
            detail: `Its answer (HTTP ${status}) isn't one that this version of Pakshi can read.`,
          });
        if (status === 204)
          return yield* Schema.decodeEffect(answer)(null).pipe(Effect.mapError(unreadable));
        const { success, errors, result } = yield* Schema.decodeEffect(Envelope)(text).pipe(
          Effect.mapError(unreadable),
        );
        if (!success || status >= 400) return yield* failureOf(request, status, errors ?? []);
        return yield* Schema.decodeUnknownEffect(answer)(result).pipe(Effect.mapError(unreadable));
      });
      return Cloudflare.of({ call });
    }),
  );
}

export const call = <A>(request: ApiCall<A>) => Cloudflare.use((api) => api.call(request));

/** `null` if Cloudflare doesn't have it. */
export const orNull = <A, R>(request: Effect.Effect<A, CloudflareFailure, R>) =>
  request.pipe(
    Effect.catchIf(
      (error) => error._tag === "CloudflareError" && error.status === 404,
      () => Effect.succeed(null),
    ),
  );

/**
 * Creates something, or finds it if Cloudflare says with `code` that it is there by now. The answer
 * to an earlier request can have been lost.
 */
export const ensure = <A, R, S>(
  create: Effect.Effect<A, CloudflareFailure, R>,
  find: Effect.Effect<A | null, CloudflareFailure, S>,
  code: number,
) =>
  create.pipe(
    Effect.catchIf(
      (error) => error._tag === "CloudflareError" && error.codes.includes(code),
      (error) => Effect.filterOrFail(find, Predicate.isNotNull, () => error),
    ),
  );
