import { type CloudflareOpContext, fromApiToken, Retry } from "@distilled.cloud/cloudflare";
import type { BinaryResponseBody } from "@distilled.cloud/cloudflare/Traits";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import { isHttpClientError } from "effect/http/HttpClientError";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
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

/** What the API token needs, in the words of Cloudflare's dashboard. */
export type Permission =
  | "Account API Tokens: Edit"
  | "Account Settings: Read"
  | "Artifacts: Edit"
  | "DNS: Edit"
  | "Email Sending: Edit"
  | "Email Sending: Read"
  | "SSL and Certificates: Edit"
  | "Workers KV Storage: Edit"
  | "Workers Observability: Read"
  | "Workers Routes: Edit"
  | "AI Search: Edit"
  | "Workers R2 Storage: Edit"
  | "Workers Scripts: Edit"
  | "Zone: Read";

interface ApiRequest {
  /** Completes the sentence "Cloudflare didn't ...". */
  readonly doing: string;
  readonly permission: Permission;
  /** Uploads of assets have a token of their own. */
  readonly token?: Redacted.Redacted;
  /** Skip automatic retries when a second request would be unsafe or pointless. */
  readonly once?: true;
}

type Operation<A> = Effect.Effect<A, Error, CloudflareOpContext>;

export interface ApiCall<A> extends ApiRequest {
  readonly operation: Operation<unknown>;
  readonly answer: Schema.Codec<A, unknown>;
}

interface Page {
  readonly result: unknown;
  readonly resultInfo?: { readonly cursor?: string | null } | null | undefined;
}

interface ApiList<A> extends ApiRequest {
  readonly operation: (cursor: string | undefined) => Operation<Page>;
  readonly answer: Schema.Codec<readonly A[], unknown>;
}

const Problem = Schema.Struct({ code: Schema.Int, message: Schema.String });
const Envelope = Schema.Struct({
  success: Schema.Boolean,
  errors: Schema.optionalKey(Schema.NullOr(Schema.Array(Problem))),
  result: Schema.optionalKey(Schema.Unknown),
  result_info: Schema.optional(
    Schema.NullOr(Schema.Struct({ cursor: Schema.optional(Schema.NullOr(Schema.String)) })),
  ),
});

/** What Cloudflare says about a real token that may not do this. It uses 403 for other things too. */
const notAllowed = [9109, 10000, 10023];

function failureOf(
  { doing, permission }: ApiRequest,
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
  const said = problems.map(({ message }) => message.trim()).join(" ") || `HTTP ${status}`;
  const detail = said.endsWith(".") ? said : `${said}.`;
  return new CloudflareError({ doing, status, codes, detail });
}

const unanswered = (doing: string, detail: string) =>
  new CloudflareError({ doing, status: 0, codes: [], detail });

const unreadable = (doing: string, status: number) =>
  new CloudflareError({
    doing,
    status,
    codes: [],
    detail: `Its answer (HTTP ${status}) isn't one that this version of Pakshi can read.`,
  });

// Distilled accepts missing success flags and collapses several codes into one error.
// Both matter before deleting a site or retrying a write. Effect caches the response bytes.
const readEnvelope = Effect.fnUntraced(function* (
  request: ApiRequest,
  response: HttpClientResponse.HttpClientResponse,
) {
  const { status } = response;
  if (status === 204) return { result: null };
  const envelope = yield* response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Envelope)),
    Effect.mapError(() => unreadable(request.doing, status)),
  );
  if (!envelope.success || status >= 400)
    return yield* failureOf(request, status, envelope.errors ?? []);
  return envelope;
});

/**
 * Such as `"default";r=1199;t=30`: the name of a limit, how many requests are left, and in how many
 * seconds there are more.
 */
const rateLimit = /^"([^"]+)";r=(\d+);t=(\d+)/u;

/**
 * How many requests stay for others who use the same sign-in. Whoever goes over Cloudflare's limit
 * waits for five minutes, with all of them.
 */
export const RequestsForOthers = Context.Reference<number>("@repo/deploy/RequestsForOthers", {
  defaultValue: () => 0,
});

const requestTimeout = "60 seconds";

/** Tries again what can work a moment later. */
export const patient = (client: HttpClient.HttpClient) =>
  client.pipe(
    HttpClient.timeout(requestTimeout),
    HttpClient.retryTransient({
      times: 5,
      schedule: Schedule.exponential("500 millis").pipe(
        Schedule.jittered,
        Schedule.while(HttpClient.retryAfterAtMost("1 minute")),
      ),
    }),
  );

/** One request budget for all Distilled operations that share a sign-in. */
export class Cloudflare extends Context.Service<
  Cloudflare,
  {
    readonly provider: (request: ApiRequest) => {
      readonly token: Effect.Effect<Redacted.Redacted>;
      readonly client: HttpClient.HttpClient;
    };
    readonly call: <A>(request: ApiCall<A>) => Effect.Effect<A, CloudflareFailure>;
    readonly list: <A>(request: ApiList<A>) => Effect.Effect<A[], CloudflareFailure>;
    readonly open: (
      request: ApiRequest & { readonly operation: Operation<{ result: BinaryResponseBody }> },
    ) => Effect.Effect<BinaryResponseBody, CloudflareFailure>;
  }
>()("@repo/deploy/Cloudflare") {
  static readonly layer = Layer.effect(
    Cloudflare,
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const impatient = yield* HttpClient.HttpClient;
      const client = patient(impatient);
      const forOthers = yield* RequestsForOthers;
      const limits = new Map<string, { readonly left: number; readonly until: number }>();

      const checkLimit = Effect.fnUntraced(function* (doing: string) {
        const now = yield* Clock.currentTimeMillis;
        if ([...limits.values()].some(({ left, until }) => left < forOthers && now < until))
          return yield* new CloudflareError({
            doing,
            status: 429,
            codes: [],
            detail: "It takes only a few more requests for some minutes, and others need those.",
          });
      });

      const trackLimit = Effect.fnUntraced(function* (
        response: HttpClientResponse.HttpClientResponse,
      ) {
        const [, limit, left, seconds] = rateLimit.exec(response.headers["ratelimit"] ?? "") ?? [];
        if (limit !== undefined) {
          const now = yield* Clock.currentTimeMillis;
          limits.set(limit, { left: Number(left), until: now + Number(seconds) * 1000 });
        }
      });
      const transport = HttpClient.tap(client, trackLimit);
      const single = HttpClient.tap(impatient, trackLimit);

      const run = Effect.fn("Cloudflare.run")(
        function* <A>(request: ApiRequest, operation: Operation<A>, binary = false) {
          const { doing, once } = request;
          yield* checkLimit(doing);
          const apiToken = request.token ?? (yield* credentials.token);
          let response: HttpClientResponse.HttpClientResponse | undefined;
          const capture = HttpClient.tap(once ? single : transport, (received) =>
            Effect.sync(() => {
              response = received;
            }),
          );
          const attempt = operation.pipe(
            Retry.none,
            Effect.provide(fromApiToken({ apiToken })),
            Effect.provideService(HttpClient.HttpClient, capture),
          );
          const outcome = yield* Effect.result(attempt);
          if (outcome._tag === "Failure" && isHttpClientError(outcome.failure))
            return yield* unanswered(doing, outcome.failure.message);
          if (!response) return yield* unanswered(doing, "No response from Cloudflare.");
          const { status } = response;

          const empty =
            (!binary || status >= 400) && (yield* readEnvelope(request, response)).result === null;
          if (outcome._tag === "Failure") return yield* unreadable(doing, status);
          return { value: outcome.success, status, empty };
        },
        (effect, { once, doing }, _operation, binary = false) =>
          once && !binary
            ? Effect.timeoutOrElse(effect, {
                duration: requestTimeout,
                orElse: () => unanswered(doing, "The request timed out."),
              })
            : effect,
      );

      const call = Effect.fnUntraced(function* <A>(request: ApiCall<A>) {
        const { value, status, empty } = yield* run(request, request.operation);
        return yield* Schema.decodeUnknownEffect(request.answer)(empty ? null : value).pipe(
          Effect.mapError(() => unreadable(request.doing, status)),
        );
      });
      const list = Effect.fnUntraced(function* <A>(request: ApiList<A>) {
        const all: A[] = [];
        let cursor: string | undefined;
        do {
          const { value, status } = yield* run(request, request.operation(cursor));
          const items = yield* Schema.decodeUnknownEffect(request.answer)(value.result).pipe(
            Effect.mapError(() => unreadable(request.doing, status)),
          );
          all.push(...items);
          cursor = value.resultInfo?.cursor ?? undefined;
        } while (cursor);
        return all;
      });
      return Cloudflare.of({
        provider: (request) => ({
          token: credentials.token.pipe(Effect.orDie),
          client: HttpClient.transform(transport, (send) =>
            checkLimit(request.doing).pipe(
              Effect.andThen(send),
              Effect.tap((response) =>
                response.status === 404 ? Effect.void : readEnvelope(request, response),
              ),
              Effect.orDie,
            ),
          ),
        }),
        call,
        list,
        open: (request) =>
          Effect.map(run(request, request.operation, true), ({ value }) => value.result),
      });
    }),
  );
}

export const call = <A>(request: ApiCall<A>) => Cloudflare.use((api) => api.call(request));

/** With 410, Cloudflare says that it had something with this name before. */
const isGone = (status: number) => status === 404 || status === 410;

/** `null` if Cloudflare doesn't have it. */
export const orNull = <A, R>(request: Effect.Effect<A, CloudflareFailure, R>) =>
  request.pipe(
    Effect.catchIf(
      (error) => error._tag === "CloudflareError" && isGone(error.status),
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
