import type { FormWebhook } from "@pakshi/forms-runtime";
import * as Effect from "effect/Effect";
import { Webhook } from "standardwebhooks";

export interface WebhookBindings {
  readonly WEBHOOK_DESTINATION?: string;
  readonly WEBHOOK_URL?: string;
  readonly WEBHOOK_SECRET?: string;
}

export function webhook(
  destination: string | undefined,
  mode: string | undefined,
  bindings: WebhookBindings,
): FormWebhook | undefined {
  if (!destination) return;
  const { WEBHOOK_URL: url, WEBHOOK_SECRET: secret, WEBHOOK_DESTINATION: name } = bindings;
  const route =
    mode === "simulated"
      ? {
          url: null,
          signer: new Webhook(crypto.getRandomValues(new Uint8Array(32)), { format: "raw" }),
        }
      : mode === "production" && destination === name && url && secret
        ? { url, signer: new Webhook(secret) }
        : undefined;
  if (!route) return;
  const { signer, url: endpoint } = route;
  return ({ deliveryId, destination: target, data }) => {
    if (target !== destination) return Effect.fail("The webhook destination has changed.");
    const body = JSON.stringify({
      type: "form.submitted",
      timestamp: new Date(data.submittedAt).toISOString(),
      data,
    });
    const now = new Date();
    const headers = {
      "Content-Type": "application/json",
      "Webhook-Id": deliveryId,
      "Webhook-Timestamp": String(Math.floor(now.getTime() / 1000)),
      "Webhook-Signature": signer.sign(deliveryId, now, body),
    };
    if (!endpoint) {
      return Effect.try({
        try: () => {
          signer.verify(body, headers);
        },
        catch: () => "The test receiver rejected the webhook.",
      });
    }
    return Effect.tryPromise({
      try: async () => {
        const response = await fetch(endpoint, {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
          headers,
          body,
        });
        await response.body?.cancel();
        return response;
      },
      catch: () => "The webhook receiver did not confirm delivery.",
    }).pipe(
      Effect.flatMap((response) =>
        response.ok
          ? Effect.void
          : Effect.fail("Webhook receiver returned HTTP " + response.status + "."),
      ),
    );
  };
}
