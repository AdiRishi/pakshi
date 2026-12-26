import type { Said } from "@repo/definition/texts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { Delivery, DeliveryFailed, DeliveryRefused } from "./delivery.ts";

/** Cloudflare may not send from this address. */
const notOurs = (_: string, from: string) => forStaff.said("refused.sender", { from });
const notAccepted = forStaff.said("refused.any");

/**
 * Trying again can't change these. Those about one address name it, so each stays a problem of its
 * own. The others say the same about every email, so Studio shows them as one. Cloudflare's own
 * message can repeat an address, so the log only gets the code.
 * https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
 */
const refusals = new Map<string, (to: string, from: string) => Said>([
  ["E_VALIDATION_ERROR", (to) => forStaff.said("refused.address", { to })],
  ["E_HEADER_VALUE_INVALID", () => notAccepted],
  ["E_CONTENT_TOO_LARGE", () => forStaff.said("refused.tooLarge")],
  // Cloudflare has already tried again by itself when the other server was only busy.
  ["E_DELIVERY_FAILED", (to) => forStaff.said("refused.theirServer", { to })],
  ["E_RECIPIENT_SUPPRESSED", (to) => forStaff.said("refused.stopped", { to })],
  ["E_RECIPIENT_NOT_ALLOWED", notOurs],
  ["E_RECIPIENT_PLAN_RESTRICTED", () => forStaff.said("refused.plan")],
  ["E_SENDER_NOT_VERIFIED", notOurs],
  ["E_SENDER_DOMAIN_NOT_AVAILABLE", notOurs],
  ["E_SENDER_DOMAIN_NOT_CONFIGURED", notOurs],
  ["E_ACCOUNT_SUSPENDED", () => forStaff.said("refused.account")],
]);

/** Pakshi Cloud says this too, for the emails of one project. */
const dailyLimit = "E_DAILY_LIMIT_EXCEEDED";
const enoughForToday = forStaff.said("refused.enoughToday");

const refused = (why: string) => `Cloudflare refused the email (${why}).`;
const hasCode = Schema.is(Schema.Struct({ code: Schema.String }));

/** Cloudflare Email Service, through the `send_email` binding. */
export const cloudflareDelivery = (binding: SendEmail) =>
  Layer.succeed(Delivery, {
    state: Effect.succeed("ready" as const),
    deliver: ({ from, to, replyTo, unsubscribe, subject, text, html, attachments }) =>
      Effect.tryPromise({
        try: () =>
          binding.send({
            from: { name: from.name, email: from.address },
            to,
            subject,
            text,
            html,
            ...(attachments.length > 0 && {
              attachments: attachments.map(({ name, type, content }) => ({
                disposition: "attachment" as const,
                filename: name,
                type,
                content,
              })),
            }),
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
            return new DeliveryRefused({
              message: refused("a wrong argument"),
              says: notAccepted,
            });
          const code = hasCode(error) ? error.code : "no code";
          const why = refusals.get(code);
          return why === undefined
            ? new DeliveryFailed({
                message: `Cloudflare could not send the email (${code}).`,
                ...(code === dailyLimit && { says: enoughForToday }),
              })
            : new DeliveryRefused({ message: refused(code), says: why(to, from.address) });
        },
      }).pipe(Effect.asVoid),
  });
