import { ProviderRefused, ProviderUnclear } from "@repo/payments/provider";
import { ask, hideSecrets, understand } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { CoercibleRecord } from "effect/http/UrlParams";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ErrorAnswer, reasonIn } from "./objects.ts";

/** Stripe changes names and rules between versions, so a new one needs a look at every request. */
export const apiVersion = "2026-12-16.endive";

/** Stripe read the request and said no. */
export class StripeDeclined extends Schema.TaggedError<
  StripeDeclined,
  { readonly brand: unique symbol }
>("@repo/stripe/StripeDeclined")("StripeDeclined", {
  message: Schema.String,
  missing: Schema.Boolean,
  /** The payment that Stripe made and that the bank then declined. */
  payment: Schema.NullOr(Schema.String),
}) {}

export const refused = ({ message }: StripeDeclined) => new ProviderRefused({ message });
/** For a question that changes nothing, a no is only a missing answer. */
export const unanswered = ({ message }: StripeDeclined) =>
  new ProviderUnclear({ message, keyRefused: false });

type Answers = Schema.ConstraintDecoder<unknown>;
type Fields = CoercibleRecord;

export type StripeApi = ReturnType<typeof stripeApi>;

export function stripeApi(secretKey: Redacted.Redacted) {
  const send = Effect.fnUntraced(function* <S extends Answers>(
    request: HttpClientRequest.HttpClientRequest,
    schema: S,
  ) {
    const { ok, text } = yield* ask(
      "Stripe",
      request.pipe(
        HttpClientRequest.prependUrl("https://api.stripe.com/v1/"),
        HttpClientRequest.bearerToken(secretKey),
        HttpClientRequest.setHeader("Stripe-Version", apiVersion),
      ),
      reasonIn,
    );
    if (ok) return yield* understand("Stripe", schema, text);
    const { type, code, message, payment_intent } = (yield* understand("Stripe", ErrorAnswer, text))
      .error;
    const says = `Stripe says: ${hideSecrets(message ?? code ?? type)}`;
    // The first question with this name was another one, and may have been answered with a yes.
    if (type === "idempotency_error" || type === "api_error")
      return yield* new ProviderUnclear({ message: says, keyRefused: false });
    return yield* new StripeDeclined({
      message: says,
      missing: code === "resource_missing",
      payment: payment_intent?.id ?? null,
    });
  });

  const get = <S extends Answers>(path: string, schema: S, query: Fields = {}) =>
    send(HttpClientRequest.get(path).pipe(HttpClientRequest.setUrlParams(query)), schema).pipe(
      Effect.catchTag("StripeDeclined", (declined) => Effect.fail(unanswered(declined))),
    );

  return {
    get,
    /** `once`: Stripe gives the first answer again for at least a day, and does nothing twice. */
    post: <S extends Answers>(path: string, schema: S, body: Fields = {}, once?: string) =>
      send(
        HttpClientRequest.post(path).pipe(
          HttpClientRequest.bodyUrlParams(body),
          once === undefined
            ? (request) => request
            : HttpClientRequest.setHeader("Idempotency-Key", once),
        ),
        schema,
      ),
    remove: (path: string) =>
      send(HttpClientRequest.delete(path), Schema.Struct({ deleted: Schema.Boolean })),
    /** Everything in a list, the newest first. */
    list: <S extends Schema.Codec<{ readonly id: string }, unknown>>(
      path: string,
      item: S,
      query: Fields = {},
    ) => {
      const Page = Schema.Struct({ data: Schema.Array(item), has_more: Schema.Boolean });
      return Stream.paginate(Option.none<string>(), (after) =>
        get(path, Page, {
          ...query,
          limit: 100,
          starting_after: Option.getOrUndefined(after),
        }).pipe(
          Effect.map(({ data, has_more }) => {
            const last = data.at(-1);
            const next = has_more && last ? Option.some(Option.some(last.id)) : Option.none();
            return [data, next] as const;
          }),
        ),
      );
    },
  };
}
