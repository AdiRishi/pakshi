import type { TimeoutError } from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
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

/** A path of Cloudflare's API, which only `at` makes. */
export class ApiPath {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

function partOf(part: string) {
  // A URL has no way to write one of these as a name, and takes it for the folder above.
  if (part === "" || part === "." || part === "..")
    throw new Error(`"${part}" can't be a part of a path of Cloudflare's API.`);
  return encodeURIComponent(part);
}

/**
 * Puts a path together, as in at`/accounts/${id}/workers`. Each text is one part of it, whatever its
 * characters, so a name can't lead to something else in the account.
 */
export const at = (texts: TemplateStringsArray, ...parts: readonly (string | ApiPath)[]) =>
  new ApiPath(
    String.raw(
      { raw: texts },
      ...parts.map((part) => (part instanceof ApiPath ? part.text : partOf(part))),
    ),
  );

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
  readonly method: HttpMethod;
  readonly path: ApiPath;
  readonly query?: { readonly [name: string]: string | readonly string[] };
  readonly body?: Schema.Json | FormData | Uint8Array;
  /** Uploads of assets have a token of their own. */
  readonly token?: Redacted.Redacted;
  /** Skip automatic retries when a second request would be unsafe or pointless. */
  readonly once?: true;
}
export interface ApiCall<A> extends ApiRequest {
  readonly answer: Schema.Codec<A, unknown>;
}

const Problem = Schema.Struct({ code: Schema.Int, message: Schema.String });
const Envelope = Schema.fromJsonString(
  Schema.Struct({
    success: Schema.Boolean,
    errors: Schema.optionalKey(Schema.NullOr(Schema.Array(Problem))),
    result: Schema.optionalKey(Schema.Unknown),
    result_info: Schema.optional(
      Schema.NullOr(Schema.Struct({ cursor: Schema.optional(Schema.NullOr(Schema.String)) })),
    ),
  }),
);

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

const unreadable = (doing: string, status: number) =>
  new CloudflareError({
    doing,
    status,
    codes: [],
    detail: `Its answer (HTTP ${status}) isn't one that this version of Pakshi can read.`,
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

/** The only place that talks to Cloudflare's API. Its tries again are safe: see `ensure`. */
export class Cloudflare extends Context.Service<
  Cloudflare,
  {
    readonly call: <A>(request: ApiCall<A>) => Effect.Effect<A, CloudflareFailure>;
    /** Reads a list that Cloudflare gives in pages, with a cursor to the next one. */
    readonly list: <A>(request: ApiCall<readonly A[]>) => Effect.Effect<A[], CloudflareFailure>;
    /** Reads something that isn't JSON. */
    readonly download: (request: ApiRequest) => Effect.Effect<Uint8Array, CloudflareFailure>;
    /** The same for something that may not fit into memory: the answer, with its body still to read. */
    readonly open: (
      request: ApiRequest,
    ) => Effect.Effect<HttpClientResponse.HttpClientResponse, CloudflareFailure>;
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

      const send = Effect.fnUntraced(function* (request: ApiRequest) {
        const { doing, method, path, query, body, once } = request;
        const now = yield* Clock.currentTimeMillis;
        if ([...limits.values()].some(({ left, until }) => left < forOthers && now < until))
          return yield* new CloudflareError({
            doing,
            status: 429,
            codes: [],
            detail: "It takes only a few more requests for some minutes, and others need those.",
          });
        const token = request.token ?? (yield* credentials.token);
        const base = HttpClientRequest.make(method)(origin + path.text).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.setUrlParams(query ?? {}),
        );
        const withBody = () => {
          if (body === undefined) return base;
          if (body instanceof FormData) return HttpClientRequest.bodyFormData(base, body);
          if (body instanceof Uint8Array) return HttpClientRequest.bodyUint8Array(base, body);
          return HttpClientRequest.bodyJsonUnsafe(base, body);
        };
        const response = yield* (once ? impatient : client).execute(withBody());
        const [, limit, left, seconds] = rateLimit.exec(response.headers["ratelimit"] ?? "") ?? [];
        if (limit !== undefined)
          limits.set(limit, { left: Number(left), until: now + Number(seconds) * 1000 });
        return response;
      });
      const orUnanswered = ({ doing }: ApiRequest) =>
        Effect.mapError((error: HttpClientError | TimeoutError | CloudflareFailure) =>
          error._tag === "HttpClientError" || error._tag === "TimeoutError"
            ? new CloudflareError({ doing, status: 0, codes: [], detail: error.message })
            : error,
        );
      const readEnvelope = (doing: string, status: number, text: string) =>
        Schema.decodeEffect(Envelope)(text).pipe(Effect.mapError(() => unreadable(doing, status)));

      const ask = Effect.fn("Cloudflare.ask")(
        function* <A>(request: ApiCall<A>) {
          const { doing, answer } = request;
          const response = yield* send(request);
          const { status } = response;
          const { success, errors, result, result_info } =
            status === 204
              ? { success: true, errors: [], result: null, result_info: null }
              : yield* readEnvelope(doing, status, yield* response.text);
          if (!success || status >= 400) return yield* failureOf(request, status, errors ?? []);
          const found = yield* Schema.decodeUnknownEffect(answer)(result).pipe(
            Effect.mapError(() => unreadable(doing, status)),
          );
          return { found, cursor: result_info?.cursor ?? "" };
        },
        (effect, request) =>
          orUnanswered(request)(request.once ? Effect.timeout(effect, requestTimeout) : effect),
      );
      const list = Effect.fnUntraced(function* <A>(request: ApiCall<readonly A[]>) {
        const all: A[] = [];
        let cursor = "";
        do {
          const page = yield* ask({
            ...request,
            query: { ...request.query, ...(cursor && { cursor }) },
          });
          all.push(...page.found);
          cursor = page.cursor;
        } while (cursor);
        return all;
      });
      const download = Effect.fn("Cloudflare.download")(
        function* (request: ApiRequest) {
          const response = yield* send(request);
          const { status } = response;
          if (status < 400) return new Uint8Array(yield* response.arrayBuffer);
          const { errors } = yield* readEnvelope(request.doing, status, yield* response.text);
          return yield* failureOf(request, status, errors ?? []);
        },
        (effect, request) => orUnanswered(request)(effect),
      );
      const open = Effect.fn("Cloudflare.open")(
        function* (request: ApiRequest) {
          const response = yield* send(request);
          const { status } = response;
          if (status < 400) return response;
          const { errors } = yield* readEnvelope(request.doing, status, yield* response.text);
          return yield* failureOf(request, status, errors ?? []);
        },
        (effect, request) => orUnanswered(request)(effect),
      );
      return Cloudflare.of({
        call: (request) => Effect.map(ask(request), ({ found }) => found),
        list,
        download,
        open,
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
