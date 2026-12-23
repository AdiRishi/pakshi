import type { SendEmail } from "@cloudflare/workers-types";
import type { EmailProvider } from "@pakshi/email-service";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const address = Schema.String.check(Schema.isPattern(/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/u));

export const EmailRoute = Schema.Struct({
  from: address,
  to: address,
  destination: Schema.NonEmptyString.check(Schema.isTrimmed()),
});
export type EmailRoute = typeof EmailRoute.Type;

export class InvalidEmail extends Error {}

interface EmailSettings {
  readonly mode: string | undefined;
  readonly notify?: string | undefined;
  readonly email?: { readonly [K in keyof EmailRoute]: EmailRoute[K] | undefined } | undefined;
}

const isRoute = Schema.is(EmailRoute);

export function checkEmail({
  mode,
  notify,
  email,
}: EmailSettings): EmailRoute | "simulated" | undefined {
  if (mode !== "production" && mode !== "simulated") {
    throw new InvalidEmail("Choose a production or simulated Runtime.");
  }
  if (!notify) return;
  if (mode === "simulated") return mode;
  if (!isRoute(email) || email.destination !== notify) {
    throw new InvalidEmail(
      "Configure a Cloudflare Email Service sender and recipient for the destination in forms.notify.",
    );
  }
  return email;
}

export function cloudflareEmail(binding: SendEmail, route: EmailRoute): EmailProvider {
  return {
    send({ deliveryId, receipt, destination }) {
      if (destination !== route.destination) {
        return Effect.fail("The notification destination is no longer configured.");
      }
      return Effect.asVoid(
        Effect.tryPromise({
          try: () =>
            binding.send({
              from: route.from,
              to: route.to,
              subject: "New form submission",
              text: `Open submission ${receipt} in the staff inbox to read the answers.`,
              headers: { "X-Pakshi-Delivery": deliveryId },
            }),
          catch: () => "Cloudflare Email Service could not send the notification.",
        }),
      );
    },
  };
}
