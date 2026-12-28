import { ProviderRefused, type Webhook, type Webhooks } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { apiVersion, unanswered, refused, type StripeApi } from "./api.ts";
import { noticeEvents } from "./notices.ts";
import { WebhookEndpoint } from "./objects.ts";

const Deleted = Schema.Struct({ deleted: Schema.Literal(true) });

export const webhooks = (api: StripeApi, ownerHasOne: boolean): Webhooks => ({
  connect: Effect.fn("Stripe.connect")(
    function* (url, last) {
      if (ownerHasOne) return null;
      const known = yield* api.list("webhook_endpoints", WebhookEndpoint).pipe(
        Stream.filter(
          (endpoint) =>
            endpoint.id === last?.id || (endpoint.url === url && endpoint.description === "Pakshi"),
        ),
        Stream.runCollect,
      );
      const wanted = { url, "enabled_events[]": noticeEvents };
      // Stripe can't change the version of an endpoint.
      const stays = known.some(
        ({ id, api_version }) => id === last?.id && api_version === apiVersion,
      );
      if (last && stays)
        yield* api.post(`webhook_endpoints/${last.id}`, WebhookEndpoint, {
          ...wanted,
          disabled: false,
        });
      const next = last && stays ? { ...last, url } : yield* create(api, wanted);
      const others = known.filter(({ id }) => id !== next.id);
      yield* Effect.forEach(others, ({ id }) => api.remove(`webhook_endpoints/${id}`, Deleted));
      return next;
    },
    Effect.catchTag("StripeDeclined", (declined) => Effect.fail(refused(declined))),
  ),
  disconnect: Effect.fn("Stripe.disconnect")(
    (id: string) => Effect.asVoid(api.remove(`webhook_endpoints/${id}`, Deleted)),
    Effect.catchTag("StripeDeclined", (error) =>
      error.missing ? Effect.void : Effect.fail(unanswered(error)),
    ),
  ),
});

/** Stripe tells the secret only once, so an endpoint whose secret is lost gets a new one. */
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
  return { id, url, secret: Redacted.make(secret) } satisfies Webhook;
});
