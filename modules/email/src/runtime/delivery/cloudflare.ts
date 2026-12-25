import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Delivery, DeliveryFailed, DeliveryRefused } from "./delivery.ts";

const sender = "Check the domain of `email.from` in Cloudflare Email Service.";

/**
 * Trying again can't change these. Cloudflare's own message can repeat an address, so staff and the
 * log get ours. https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
 */
const refusals = new Map([
  ["E_VALIDATION_ERROR", "Cloudflare did not accept the email or one of its addresses."],
  ["E_CONTENT_TOO_LARGE", "The email is too large."],
  // Cloudflare has already tried again by itself when the other server was only busy.
  ["E_DELIVERY_FAILED", "The recipient's mail server did not accept the email."],
  [
    "E_RECIPIENT_SUPPRESSED",
    "Cloudflare no longer sends to this address, because of a bounce or a complaint.",
  ],
  ["E_RECIPIENT_NOT_ALLOWED", `This site may only send to verified addresses. ${sender}`],
  [
    "E_RECIPIENT_PLAN_RESTRICTED",
    "This Cloudflare plan only sends to verified addresses. Verify the address or change the plan.",
  ],
  ["E_SENDER_NOT_VERIFIED", sender],
  ["E_SENDER_DOMAIN_NOT_AVAILABLE", sender],
  ["E_SENDER_DOMAIN_NOT_CONFIGURED", sender],
  ["E_ACCOUNT_SUSPENDED", "Cloudflare has paused sending for this account."],
]);

const hasCode = Schema.is(Schema.Struct({ code: Schema.String }));

/** Cloudflare Email Service, through the `send_email` binding. */
export const cloudflareDelivery = (binding: SendEmail) =>
  Layer.succeed(Delivery, {
    deliver: ({ from, to, replyTo, unsubscribe, subject, text, html }) =>
      Effect.tryPromise({
        try: () =>
          binding.send({
            from: { name: from.name, email: from.address },
            to,
            subject,
            text,
            html,
            ...(replyTo !== null && { replyTo }),
            ...(unsubscribe !== null && {
              // https://datatracker.ietf.org/doc/html/rfc8058
              headers: {
                "List-Unsubscribe": `<${unsubscribe}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }),
          }),
        catch: (error) => {
          // The binding throws this without a code when an argument has the wrong form.
          if (error instanceof TypeError)
            return new DeliveryRefused({ message: "Cloudflare did not accept the email." });
          const code = hasCode(error) ? error.code : "no code";
          const refusal = refusals.get(code);
          return refusal === undefined
            ? new DeliveryFailed({ message: `Cloudflare could not send the email (${code}).` })
            : new DeliveryRefused({ message: refusal });
        },
      }).pipe(Effect.asVoid),
  });
