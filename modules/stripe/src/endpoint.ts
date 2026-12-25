import { ProviderRefused } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { apiVersion, refused, type StripeApi, stripeApi } from "./api.ts";
import { noticeEvents } from "./notices.ts";
import { WebhookEndpoint } from "./objects.ts";

/** Where Stripe sends its notices. */
export interface Webhook {
  readonly id: string;
  readonly url: string;
  /** Signs the notices. Stripe tells it only once. */
  readonly secret: Redacted.Redacted;
}

/**
 * Makes Stripe send its notices to `url`, which only this site uses, and answers with the webhook to
 * keep. A deployment calls it each time. The webhook from before moves to a new address.
 */
export const sendNoticesTo = Effect.fn("Stripe.sendNoticesTo")(
  function* ({
    url,
    secretKey,
    webhook,
  }: {
    readonly url: string;
    readonly secretKey: Redacted.Redacted;
    /** From the last time, or `null`. */
    readonly webhook: Webhook | null;
  }) {
    const api = stripeApi(secretKey);
    const known = yield* api.list("webhook_endpoints", WebhookEndpoint).pipe(
      Stream.filter((endpoint) => endpoint.id === webhook?.id || endpoint.url === url),
      Stream.runCollect,
    );
    const wanted = { url, "enabled_events[]": noticeEvents };
    // Stripe can't change the version of an endpoint.
    const stays = known.some(
      ({ id, api_version }) => id === webhook?.id && api_version === apiVersion,
    );
    if (webhook && stays)
      yield* api.post(`webhook_endpoints/${webhook.id}`, WebhookEndpoint, {
        ...wanted,
        disabled: false,
      });
    const next = webhook && stays ? { ...webhook, url } : yield* create(api, wanted);
    const others = known.filter(({ id }) => id !== next.id);
    yield* Effect.forEach(others, ({ id }) => api.remove(`webhook_endpoints/${id}`));
    return next;
  },
  Effect.catchTag("StripeDeclined", (declined) => Effect.fail(refused(declined))),
);

const create = Effect.fnUntraced(function* (
  api: StripeApi,
  wanted: { readonly url: string; readonly "enabled_events[]": typeof noticeEvents },
) {
  const { id, url, secret } = yield* api.post("webhook_endpoints", WebhookEndpoint, {
    ...wanted,
    api_version: apiVersion,
    description: "Pakshi",
  });
  if (secret === undefined)
    return yield* new ProviderRefused({ message: "Stripe did not give a signing secret." });
  const made: Webhook = { id, url, secret: Redacted.make(secret) };
  return made;
});

/** Makes Stripe forget a webhook. One that is gone already is fine. */
export const stopNotices = Effect.fn("Stripe.stopNotices")(
  function* ({ id, secretKey }: { readonly id: string; readonly secretKey: Redacted.Redacted }) {
    yield* stripeApi(secretKey).remove(`webhook_endpoints/${id}`);
  },
  Effect.catchTag("StripeDeclined", () => Effect.void),
);
