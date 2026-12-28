import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientRequest } from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

import { ProviderUnclear } from "../provider/errors.ts";
import { hideSecrets } from "./hide-secrets.ts";

/** Long enough for a bank that asks another bank. */
export const patience = "25 seconds";

/**
 * Asks a provider. This succeeds only if the provider surely read the question: `ok` is a yes, and
 * otherwise it said no and did nothing. Everything else is `ProviderUnclear`.
 *
 * `reasonIn` reads why the provider said no. Stripe names the permission that a key lacks.
 */
export const ask = Effect.fn("Provider.ask")(
  function* (
    provider: string,
    request: HttpClientRequest,
    reasonIn: (text: string) => string | null,
  ) {
    const unclear = (message: string, keyRefused = false) =>
      new ProviderUnclear({ message: `${provider} ${message}`, keyRefused });

    const { status, text } = yield* HttpClient.execute(request).pipe(
      Effect.flatMap((response) =>
        Effect.map(response.text, (body) => ({ status: response.status, text: body })),
      ),
      Effect.timeout(patience),
      Effect.mapError(({ _tag }) =>
        unclear(
          _tag === "TimeoutError" ? `did not answer in ${patience}.` : "could not be reached.",
        ),
      ),
    );
    if (status === 408) return yield* unclear("timed out (408).");
    if (status === 401) return yield* unclear("did not accept the key.", true);
    if (status === 403)
      return yield* unclear(
        `did not let this key do it. ${hideSecrets(reasonIn(text) ?? "")}`.trim(),
        true,
      );
    // 409 is a second question about something that the first one is still changing.
    if (status < 200 || (status >= 300 && status < 400) || status >= 500 || status === 409)
      return yield* unclear(`could not answer (${status}).`);
    if (status === 429) return yield* unclear("got too many questions at once (429).");
    return { ok: status < 300, text };
  },
  Effect.provide(FetchHttpClient.layer),
  // The key must not follow a redirect to another address.
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
);

/** Reads an answer. One that we don't understand says nothing about what happened. */
export const understand = <S extends Schema.ConstraintDecoder<unknown>>(
  provider: string,
  schema: S,
  text: string,
): Effect.Effect<S["Type"], ProviderUnclear> =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(text).pipe(
    Effect.mapError(
      () =>
        new ProviderUnclear({
          message: `${provider} answered something that Pakshi doesn't understand.`,
          keyRefused: false,
        }),
    ),
  );
