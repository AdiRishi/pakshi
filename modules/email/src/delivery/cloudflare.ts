import type { Said } from "@repo/definition/texts";
import { hour } from "@repo/definition/time";
import type { EmailPurpose } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { Delivery, DeliveryFailed, DeliveryRefused, DeliveryUncertain } from "./delivery.ts";

/** Cloudflare may not send from this address. */
const notOurs = (from: string) => forStaff.said("refused.sender", { from });
/** The host's own domain. Nobody who looks after the site can set that up. */
const notOfHost = (from: string) => forStaff.said("refused.hostSender", { from });
const notAccepted = forStaff.said("refused.any");

/**
 * Trying again can't change these. Those about one address name it, so each stays a problem of its
 * own. The others say the same about every email, so Studio shows them as one. Cloudflare's own
 * message can repeat an address, so the log only gets the code.
 * https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
 */
type About = DeliveryRefused["about"];
const refusals = new Map<string, readonly [About, (to: string, from: string) => Said]>([
  ["E_VALIDATION_ERROR", ["reader", (to) => forStaff.said("refused.address", { to })]],
  ["E_HEADER_VALUE_INVALID", ["service", () => notAccepted]],
  ["E_CONTENT_TOO_LARGE", ["service", () => forStaff.said("refused.tooLarge")]],
  // Cloudflare has already tried again by itself when the other server was only busy.
  ["E_DELIVERY_FAILED", ["reader", (to) => forStaff.said("refused.theirServer", { to })]],
  ["E_RECIPIENT_SUPPRESSED", ["reader", (to) => forStaff.said("refused.stopped", { to })]],
  ["E_RECIPIENT_NOT_ALLOWED", ["sender", (_, from) => notOurs(from)]],
  ["E_RECIPIENT_PLAN_RESTRICTED", ["service", () => forStaff.said("refused.plan")]],
  ["E_SENDER_NOT_VERIFIED", ["sender", (_, from) => notOurs(from)]],
  ["E_SENDER_DOMAIN_NOT_AVAILABLE", ["sender", (_, from) => notOurs(from)]],
  ["E_SENDER_DOMAIN_NOT_CONFIGURED", ["sender", (_, from) => notOurs(from)]],
  ["E_ACCOUNT_SUSPENDED", ["service", () => forStaff.said("refused.account")]],
]);

/** Pakshi Cloud says this too, for one project, and then it knows from when there is room again. */
const dailyLimit = "E_DAILY_LIMIT_EXCEEDED";
/** Cloudflare itself doesn't say when. */
const askAgainAfter = hour;
const hostLimit = Schema.is(Schema.Struct({ roomAt: Schema.NullOr(Schema.Finite) }));
const enoughForToday = forStaff.said("refused.enoughToday");
const waitsForRoom = forStaff.said("refused.waits");

const refused = (why: string) => `Cloudflare refused the email (${why}).`;
const hasCode = Schema.is(Schema.Struct({ code: Schema.String }));

/** Cloudflare's own `send_email` takes only the email. On Pakshi Cloud, the edge counts by purpose. */
interface Binding {
  readonly send: (
    email: EmailMessageBuilder,
    about: { readonly purpose: EmailPurpose },
  ) => Promise<EmailSendResult | void>;
}

/**
 * Cloudflare Email Service, through the `send_email` binding. `askSender` asks a host that sends from an
 * address of its own.
 */
export const cloudflareDelivery = (binding: Binding, askSender?: () => Promise<string>) =>
  Layer.succeed(Delivery, {
    state: Effect.succeed("ready" as const),
    sender: (address) => (askSender ? Effect.promise(() => askSender()) : Effect.succeed(address)),
    deliver: ({ purpose, from, to, replyTo, unsubscribe, subject, text, html, attachments }) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        Effect.tryPromise({
          try: () =>
            binding.send(
              {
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
              },
              { purpose },
            ),
          catch: (error) => {
            if (!hasCode(error))
              return new DeliveryUncertain({ message: "Cloudflare did not confirm the send." });
            const { code } = error;
            if (code === "E_MAIL_UNAVAILABLE")
              return new DeliveryFailed({
                message: "The host could not authorize email delivery.",
                says: forStaff.said("hostUnavailable"),
              });
            if (code === "E_EMAIL_SENDING_NOT_READY")
              return new DeliveryFailed({
                message: "Cloudflare has not finished setting up email sending.",
                says: forStaff.said("refused.settingUp"),
              });
            const refusal = refusals.get(code);
            if (refusal) {
              const [about, why] = refusal;
              const says = why(to, from.address);
              return new DeliveryRefused({ message: refused(code), says, about });
            }
            if (code !== dailyLimit && code !== "E_RATE_LIMIT_EXCEEDED")
              return new DeliveryUncertain({ message: "Cloudflare did not confirm the send." });
            if (code === dailyLimit && purpose === "code" && hostLimit(error))
              return new DeliveryRefused({
                message: refused(code),
                says: enoughForToday,
                about: "service",
              });
            return new DeliveryFailed({
              message: `Cloudflare could not send the email (${code}).`,
              ...(code === dailyLimit &&
                // A code is of no use by then, so its reader hears at once that it didn't go out.
                (purpose === "code"
                  ? { says: enoughForToday }
                  : {
                      says: waitsForRoom,
                      againAt:
                        hostLimit(error) && error.roomAt !== null
                          ? error.roomAt
                          : now + askAgainAfter,
                    })),
            });
          },
        }),
      ).pipe(
        Effect.map((result) => result?.messageId),
        Effect.catchTag("DeliveryRefused", (refusal) => {
          const { message, about } = refusal;
          if (!askSender || about !== "sender") return Effect.fail(refusal);
          // It asks only now, so an email that goes out costs no second call to the host.
          return Effect.tryPromise(() => askSender()).pipe(
            Effect.match({ onSuccess: notOfHost, onFailure: () => notAccepted }),
            Effect.flatMap((says) => Effect.fail(new DeliveryRefused({ message, says, about }))),
          );
        }),
      ),
  });
