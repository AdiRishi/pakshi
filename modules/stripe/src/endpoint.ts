import { ProviderRefused } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { apiVersion, refused, stripeApi } from "./api.ts";
import { noticeEvents } from "./notices.ts";
import { WebhookEndpoint } from "./objects.ts";

/**
 * Makes Stripe send its notices to `url`, which only this site uses, and answers with the signing
 * secret to keep. A deployment calls it each time. Stripe shows a secret only once, so without the
 * one from before this makes a new endpoint.
 */
export const sendNoticesTo = Effect.fn("Stripe.sendNoticesTo")(
  function* ({
    url,
    secretKey,
    secret,
  }: {
    readonly url: string;
    readonly secretKey: Redacted.Redacted;
    /** From the last time, or `null`. */
    readonly secret: Redacted.Redacted | null;
  }) {
    const api = stripeApi(secretKey);
    const known = yield* api.list("webhook_endpoints", WebhookEndpoint).pipe(
      Stream.filter((endpoint) => endpoint.url === url),
      Stream.runCollect,
    );
    const events = { "enabled_events[]": noticeEvents };
    // Stripe can't change the version of an endpoint.
    const [current] = known.filter((endpoint) => endpoint.api_version === apiVersion);
    if (secret && current && known.length === 1) {
      yield* api.post(`webhook_endpoints/${current.id}`, WebhookEndpoint, {
        ...events,
        disabled: false,
      });
      return secret;
    }
    const made = yield* api.post("webhook_endpoints", WebhookEndpoint, {
      ...events,
      url,
      api_version: apiVersion,
      description: "Pakshi",
    });
    if (made.secret === undefined)
      return yield* new ProviderRefused({ message: "Stripe did not give a signing secret." });
    yield* Effect.forEach(known, ({ id }) => api.remove(`webhook_endpoints/${id}`));
    return Redacted.make(made.secret);
  },
  Effect.catchTag("StripeDeclined", (declined) => Effect.fail(refused(declined))),
);
