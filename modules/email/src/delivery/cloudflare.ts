import type { Words } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Delivery, DeliveryFailed, DeliveryRefused } from "./delivery.ts";

/** The same words for every email that this stops, so Studio shows them as one problem. */
const sender = {
  en: "The site may not send emails from its address yet, so nobody gets any. Whoever looks after the site sets up the domain of `email.from` in Cloudflare Email Service.",
  fr: "Le site n'a pas encore le droit d'envoyer des e-mails depuis son adresse, et personne n'en reçoit. La personne qui s'occupe du site configure le domaine de `email.from` dans Cloudflare Email Service.",
};
const notAccepted = {
  en: "Cloudflare did not accept this email.",
  fr: "Cloudflare n'a pas accepté cet e-mail.",
};

/**
 * Trying again can't change these. Those about one address name it, so each stays a problem of its
 * own. Cloudflare's own message can repeat an address, so the log only gets the code. https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
 */
const refusals = new Map<string, (to: string) => Words>([
  [
    "E_VALIDATION_ERROR",
    (to) => ({
      en: `Cloudflare did not accept this email. Check the address ${to}.`,
      fr: `Cloudflare n'a pas accepté cet e-mail. Vérifiez l'adresse ${to}.`,
    }),
  ],
  ["E_HEADER_VALUE_INVALID", () => notAccepted],
  [
    "E_CONTENT_TOO_LARGE",
    () => ({ en: "The email is too large.", fr: "L'e-mail est trop volumineux." }),
  ],
  // Cloudflare has already tried again by itself when the other server was only busy.
  [
    "E_DELIVERY_FAILED",
    (to) => ({
      en: `The mail server of ${to} did not accept the email. Check the address.`,
      fr: `Le serveur de ${to} n'a pas accepté l'e-mail. Vérifiez l'adresse.`,
    }),
  ],
  [
    "E_RECIPIENT_SUPPRESSED",
    (to) => ({
      en: `Cloudflare no longer sends to ${to}, because an email came back or somebody complained. Check the address.`,
      fr: `Cloudflare n'envoie plus rien à ${to}, parce qu'un e-mail est revenu ou que quelqu'un s'est plaint. Vérifiez l'adresse.`,
    }),
  ],
  ["E_RECIPIENT_NOT_ALLOWED", () => sender],
  [
    "E_RECIPIENT_PLAN_RESTRICTED",
    () => ({
      en: "The site's Cloudflare plan only sends to verified addresses. Whoever looks after the site can change the plan.",
      fr: "L'abonnement Cloudflare du site n'envoie qu'à des adresses vérifiées. La personne qui s'occupe du site peut changer d'abonnement.",
    }),
  ],
  ["E_SENDER_NOT_VERIFIED", () => sender],
  ["E_SENDER_DOMAIN_NOT_AVAILABLE", () => sender],
  ["E_SENDER_DOMAIN_NOT_CONFIGURED", () => sender],
  [
    "E_ACCOUNT_SUSPENDED",
    () => ({
      en: "Cloudflare has paused all emails of this account. Whoever looks after the site can ask Cloudflare why.",
      fr: "Cloudflare a suspendu tous les e-mails de ce compte. La personne qui s'occupe du site peut demander pourquoi à Cloudflare.",
    }),
  ],
]);

/** Pakshi Cloud says this too, for the emails of one project. */
const dailyLimit = "E_DAILY_LIMIT_EXCEEDED";
const enoughForToday = {
  en: "The site has sent as many emails as it may in one day. It can send again tomorrow.",
  fr: "Le site a envoyé autant d'e-mails qu'il peut en envoyer en un jour. Il pourra de nouveau en envoyer demain.",
};

const refused = (why: string) => `Cloudflare refused the email (${why}).`;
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
            return new DeliveryRefused({
              message: refused("a wrong argument"),
              words: notAccepted,
            });
          const code = hasCode(error) ? error.code : "no code";
          const refusal = refusals.get(code);
          return refusal === undefined
            ? new DeliveryFailed({
                message: `Cloudflare could not send the email (${code}).`,
                ...(code === dailyLimit && { words: enoughForToday }),
              })
            : new DeliveryRefused({ message: refused(code), words: refusal(to) });
        },
      }).pipe(Effect.asVoid),
  });
