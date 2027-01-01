import { ProviderRefused, ProviderUnclear } from "@repo/payments/provider";
import { ask, hideSecrets, understand } from "@repo/payments/provider-tools";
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
const unclear = ({ message }: { readonly message: string }) =>
  new ProviderUnclear({ message, keyRefused: false });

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
    const message = `Razorpay says: ${hideSecrets(error.description ?? error.code)}`;
    // The others mean that Razorpay or a bank had trouble, and not that the request is wrong:
    // https://razorpay.com/docs/api/error-handling#what-to-do-for-each-error-class
    if (error.code !== "BAD_REQUEST_ERROR") return yield* unclear({ message });
    return yield* new RazorpayDeclined({ message, reason: error.reason ?? "" });
  });
  const read = <S extends Answers>(path: string, schema: S, query: Input = {}) =>
    send(HttpClientRequest.get(path).pipe(HttpClientRequest.setUrlParams(query)), schema);

  return {
    get: <S extends Answers>(path: string, schema: S, query?: Input) =>
      read(path, schema, query).pipe(
        Effect.catchTag("RazorpayDeclined", (declined) => Effect.fail(unclear(declined))),
      ),
    read,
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

const pageSize = 100;

interface Page<Item> {
  readonly items?: readonly Item[];
  readonly has_more?: boolean;
}

export const allPages = Effect.fnUntraced(function* <Item>(
  read: (page: { count: number; skip: number }) => Effect.Effect<Page<Item>, ProviderUnclear>,
) {
  const all: Item[] = [];
  for (;;) {
    const { items = [], has_more } = yield* read({ count: pageSize, skip: all.length });
    all.push(...items);
    // Only disputes tell us whether another page follows.
    const more = has_more ?? items.length === pageSize;
    if (!more) return all;
    if (items.length === 0)
      return yield* unclear({
        message: "Razorpay returned an empty page with more results pending.",
      });
  }
});
