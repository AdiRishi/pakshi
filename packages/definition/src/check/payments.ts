import { ownBindings } from "../hosting/own-bindings.ts";
import { googleKeys, paymentCompanies } from "../site/owner-keys.ts";
import type { SiteDefinition } from "../site/site.ts";
import { checkSecrets } from "./basics.ts";

/**
 * What is wrong with the names of a payment provider by another author. It gets the values of its
 * secrets, so they begin with its own name: it can't ask for the key of another company, or for one
 * of Pakshi's.
 */
export function checkProvider(id: string, secrets: readonly string[]): readonly string[] {
  if (!/^[a-z][a-z0-9]*$/u.test(id))
    return [`"${id}" can't be the id of a payment provider. Use small letters and digits.`];
  const start = `${id.toUpperCase()}_`;
  const taken = [
    ...ownBindings,
    ...googleKeys,
    ...Object.values(paymentCompanies).flatMap(({ keys }) => keys),
  ];
  if (id === "pakshi" || taken.some((name) => name.startsWith(start)))
    return [`"${id}" can't be the id of a payment provider, because Pakshi uses it itself.`];
  return [
    ...checkSecrets({ secrets }),
    ...secrets
      .filter((name) => !name.startsWith(start))
      .map(
        (name) =>
          `${name} can't be a secret of the payment provider "${id}". Begin its name with ${start}.`,
      ),
  ];
}

/** The same for all that a site brings, before the Runtime gives one of them a key. */
export const checkProviders = ({
  payments,
  secrets,
}: Pick<SiteDefinition, "payments" | "secrets">): readonly string[] =>
  Object.entries(payments?.providers ?? {}).flatMap(([id, provider]) => {
    const names = Object.keys(provider.secrets);
    return [
      ...checkProvider(id, names),
      ...names
        .filter((name) => secrets.includes(name))
        .map(
          (name) =>
            `${name} is a secret of the payment provider "${id}", and Pakshi keeps it from the site's code. Take it out of secrets.`,
        ),
    ];
  });
