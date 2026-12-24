import { InvalidRelease, type Secrets } from "@pakshi/runtime";
import type { SubmissionDetail } from "@repo/forms-contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Webhook } from "standardwebhooks";
import { parse } from "tldts";

const Endpoint = Schema.String.check(
  Schema.makeFilter((value) => {
    const url = URL.parse(value);
    const { domain, isIcann, isSpecialUse } = parse(url?.hostname ?? "", {
      detectSpecialUse: true,
    });
    return (
      (url?.protocol === "https:" &&
        domain !== null &&
        isIcann === true &&
        isSpecialUse === false &&
        !url.username &&
        !url.password &&
        !value.includes("#")) ||
      "Expected a public HTTPS address"
    );
  }),
);

const prefix = "whsec_";
const SigningSecret = Schema.String.check(
  Schema.isPattern(/^whsec_[A-Za-z0-9+/]{43}=$/u, { message: "Expected a signing secret" }),
);

export class WebhookError extends Schema.TaggedError<
  WebhookError,
  { readonly brand: unique symbol }
>()("WebhookError", { message: Schema.String }) {}

function sign(webhook: Webhook, id: string, submission: SubmissionDetail) {
  const { form, receipt, revision, locale, submittedAt, answers, attachments } = submission;
  const body = JSON.stringify({
    type: "form.submitted",
    timestamp: new Date(submittedAt).toISOString(),
    data: { form, receipt, revision, locale, submittedAt, answers, attachments },
  });
  const now = new Date();
  const headers = {
    "Content-Type": "application/json",
    "Webhook-Id": id,
    "Webhook-Timestamp": String(Math.floor(now.getTime() / 1000)),
    "Webhook-Signature": webhook.sign(id, now, body),
  };
  return { body, headers };
}

/** Signs and verifies each event here, because a simulated environment has no receiver. */
export function simulatedWebhook() {
  const webhook = new Webhook(prefix + crypto.getRandomValues(new Uint8Array(32)).toBase64());
  return (id: string, submission: SubmissionDetail) =>
    Effect.try({
      try: () => {
        const { body, headers } = sign(webhook, id, submission);
        webhook.verify(body, headers);
      },
      catch: () => new WebhookError({ message: "The test receiver rejected the webhook." }),
    });
}

/** `crm` reads PAKSHI_FORMS_CRM_URL and PAKSHI_FORMS_CRM_SECRET. */
export const openWebhook = Effect.fnUntraced(function* (
  secrets: Secrets["Service"],
  setting: string,
): Effect.fn.Return<ReturnType<typeof simulatedWebhook>, InvalidRelease> {
  const url = yield* secrets.get(
    setting + "_URL",
    Endpoint,
    "a public HTTPS address without credentials or a fragment",
  );
  const secret = yield* secrets.get(
    setting + "_SECRET",
    SigningSecret,
    "whsec_ followed by 32 random bytes encoded as Base64",
  );
  const webhook = new Webhook(secret);
  return (id, submission) =>
    Effect.tryPromise({
      try: async () => {
        const response = await fetch(url, {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
          ...sign(webhook, id, submission),
        });
        await response.body?.cancel();
        return response;
      },
      catch: () => new WebhookError({ message: "The webhook receiver did not confirm delivery." }),
    }).pipe(
      Effect.flatMap(({ ok, status }) =>
        ok
          ? Effect.void
          : Effect.fail(
              new WebhookError({ message: `The webhook receiver returned HTTP ${status}.` }),
            ),
      ),
    );
});
