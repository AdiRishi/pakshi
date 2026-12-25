import { isPaymentCompany } from "../site/owner-keys.ts";
import type { SiteDefinition } from "../site/site.ts";
import { checkSecrets } from "./basics.ts";

/** The Runtime has settings of its own that begin like this. */
const taken = new Set(["pakshi", "google", "site", "studio"]);

/**
 * A provider by another author gets the values of the secrets that it names. They begin with its own
 * name, so it can't ask for the key of another company, or for one of Pakshi's.
 */
export function checkPayments({
  payments,
  secrets,
}: Pick<SiteDefinition, "payments" | "secrets">): readonly string[] {
  return Object.entries(payments?.providers ?? {}).flatMap(([id, provider]) => {
    if (!/^[a-z][a-z0-9]*$/u.test(id))
      return [`"${id}" can't be the id of a payment provider. Use small letters and digits.`];
    if (isPaymentCompany(id) || taken.has(id))
      return [`"${id}" can't be the id of a payment provider, because Pakshi uses it itself.`];
    const names = Object.keys(provider.secrets);
    const start = `${id.toUpperCase()}_`;
    return [
      ...checkSecrets({ secrets: names }),
      ...names
        .filter((name) => !name.startsWith(start))
        .map(
          (name) =>
            `${name} can't be a secret of the payment provider "${id}". Begin its name with ${start}.`,
        ),
      ...names
        .filter((name) => secrets.includes(name))
        .map(
          (name) =>
            `${name} is a secret of the payment provider "${id}", and Pakshi keeps it from the site's code. Take it out of secrets.`,
        ),
    ];
  });
}
