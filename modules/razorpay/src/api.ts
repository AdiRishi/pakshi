import { ProviderRefused, ProviderUnclear } from "@repo/payments/provider";
import { ask, forStaff, understand } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { Input } from "effect/http/UrlParams";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { ErrorAnswer, reasonIn } from "./objects.ts";

/** Razorpay read the request and said no. */
export class RazorpayDeclined extends Schema.TaggedError<
  RazorpayDeclined,
  { readonly brand: unique symbol }
>("@repo/razorpay/RazorpayDeclined")("RazorpayDeclined", {
  message: Schema.String,
  /** Such as "mandate_cancelled". Many answers have none, or "NA". */
  reason: Schema.String,
}) {}

export const refused = ({ message }: RazorpayDeclined) => new ProviderRefused({ message });
const unclear = ({ message }: { readonly message: string }, keyRefused = false) =>
  new ProviderUnclear({ message, keyRefused });

type Answers = Schema.ConstraintDecoder<unknown>;

export type RazorpayApi = ReturnType<typeof razorpayApi>;

export function razorpayApi(keyId: Redacted.Redacted, keySecret: Redacted.Redacted) {
  const send = Effect.fnUntraced(function* <S extends Answers>(
    request: HttpClientRequest.HttpClientRequest,
    schema: S,
  ) {
    const { ok, text } = yield* ask(
      "Razorpay",
      request.pipe(
        HttpClientRequest.prependUrl("https://api.razorpay.com/v1/"),
        HttpClientRequest.basicAuth(keyId, keySecret),
      ),
      reasonIn,
    );
    if (ok) return yield* understand("Razorpay", schema, text);
    const { error } = yield* understand("Razorpay", ErrorAnswer, text);
    const description = error.description ?? error.code;
    const message = `Razorpay says: ${forStaff(description)}`;
    if (/api key provided is invalid/iu.test(description)) return yield* unclear({ message }, true);
    // Such as an earlier question about the same order that Razorpay still works on.
    if (error.code !== "BAD_REQUEST_ERROR" || /in progress/iu.test(description))
      return yield* unclear({ message });
    return yield* new RazorpayDeclined({ message, reason: error.reason ?? "" });
  });
  const read = <S extends Answers>(path: string, schema: S, query: Input = {}) =>
    send(HttpClientRequest.get(path).pipe(HttpClientRequest.setUrlParams(query)), schema);

  return {
    get: <S extends Answers>(path: string, schema: S, query?: Input) =>
      read(path, schema, query).pipe(
        Effect.catchTag("RazorpayDeclined", (declined) => Effect.fail(unclear(declined))),
      ),
    /** `null` if Razorpay doesn't have it. */
    find: <S extends Answers>(path: string, schema: S) =>
      read(path, schema).pipe(Effect.catchTag("RazorpayDeclined", () => Effect.succeed(null))),
    post: <S extends Answers>(
      path: string,
      schema: S,
      body: Schema.JsonObject,
      headers: Record<string, string> = {},
    ) =>
      send(
        HttpClientRequest.post(path).pipe(
          HttpClientRequest.bodyJsonUnsafe(body),
          HttpClientRequest.setHeaders(headers),
        ),
        schema,
      ),
    put: (path: string) => send(HttpClientRequest.put(path), Schema.Unknown),
    remove: (path: string) => send(HttpClientRequest.delete(path), Schema.Unknown),
  };
}
