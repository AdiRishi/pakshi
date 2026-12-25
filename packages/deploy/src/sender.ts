import type { SiteDefinition } from "@repo/definition";
import * as Effect from "effect/Effect";

import { Account } from "./cloudflare/account.ts";
import { findZone, listSendingDomains } from "./cloudflare/email.ts";

/** "mail.club.example" is in the zone of that name, or in "club.example". */
const possibleZones = (domain: string) => {
  const labels = domain.split(".");
  return labels.slice(0, -1).map((_, index) => labels.slice(index).join("."));
};

const canSend = Effect.fnUntraced(function* (domain: string) {
  for (const name of possibleZones(domain)) {
    const zone = yield* findZone(name);
    if (zone !== null) return (yield* listSendingDomains(zone)).includes(domain);
  }
  return null;
});

/**
 * Says what is missing until the site's emails can go out, or `null` if nothing is. A deployment goes
 * on without them, because somebody else may have to set up the domain.
 */
export const checkSender = Effect.fn("checkSender")(function* ({
  email,
  accounts,
}: SiteDefinition) {
  if (!email || email.provider) return null;
  const domain = /@([^@>\s]+)>?\s*$/u.exec(email.from)?.[1]?.toLowerCase() ?? "";
  const { id } = yield* Account;
  const without = accounts?.signInWith.includes("email")
    ? "Until then no email goes out, so visitors can't sign in. To try an account yourself, run `npx pakshi sign-in <email>`."
    : "Until then no email goes out.";
  return yield* canSend(domain).pipe(
    Effect.map((ready) => {
      if (ready) return null;
      const steps =
        ready === null
          ? `This account doesn't have the domain ${domain} of email.from. Add it at https://dash.cloudflare.com/${id}/add-site, and then let it send at`
          : `The domain ${domain} of email.from can't send yet. Select Onboard Domain at`;
      return `${steps} https://dash.cloudflare.com/${id}/email-service/sending. ${without}`;
    }),
    Effect.catch(({ message }) =>
      Effect.succeed(`Pakshi couldn't check whether ${domain} can send email. ${message}`),
    ),
  );
});
