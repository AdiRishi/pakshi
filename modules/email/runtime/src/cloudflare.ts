import { EmailError, type EmailMessage } from "@pakshi/email-service";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

declare global {
  namespace Cloudflare {
    interface Env {
      /** Every Runtime that is not simulated has this binding. */
      readonly EMAIL: SendEmail;
    }
  }
}

const badSender = "Check the domain of PAKSHI_EMAIL_FROM in Cloudflare Email Service.";

/** Another attempt cannot fix these. Cloudflare's own message can repeat an address. */
const refusals = new Map([
  ["E_VALIDATION_ERROR", "Cloudflare did not accept the message or one of its addresses."],
  ["E_TOO_MANY_RECIPIENTS", "The email has more than 50 recipients."],
  ["E_CONTENT_TOO_LARGE", "The email is too large."],
  [
    "E_RECIPIENT_NOT_ALLOWED",
    `Cloudflare only lets this sender email verified addresses. ${badSender}`,
  ],
  [
    "E_RECIPIENT_PLAN_RESTRICTED",
    "This Cloudflare plan only sends to verified addresses. Verify the recipient or change the plan.",
  ],
  [
    "E_RECIPIENT_SUPPRESSED",
    "Cloudflare stopped sending to this recipient after a bounce or a complaint.",
  ],
  ["E_SENDER_NOT_VERIFIED", badSender],
  ["E_SENDER_DOMAIN_NOT_AVAILABLE", badSender],
  ["E_SENDER_DOMAIN_NOT_CONFIGURED", badSender],
  ["E_ACCOUNT_SUSPENDED", "Cloudflare has paused sending for this account."],
]);

const hasCode = Schema.is(Schema.Struct({ code: Schema.String }));

function describe<E>(error: E) {
  const code = hasCode(error) ? error.code : undefined;
  const refusal = code && refusals.get(code);
  if (refusal) return new EmailError({ message: refusal, permanent: true });
  return new EmailError({
    message: `Cloudflare Email Service could not send the email${code ? ` (${code})` : ""}.`,
    permanent: false,
  });
}

export const sendWithCloudflare =
  (binding: SendEmail, from: string) =>
  ({ to, ...message }: EmailMessage) =>
    Effect.asVoid(
      Effect.tryPromise({
        try: () => binding.send({ ...message, to: [to].flat(), from }),
        catch: describe,
      }),
    );
