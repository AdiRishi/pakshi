import { ownBindings } from "../hosting/own-bindings.ts";
import { googleKeys, paymentCompanies } from "../site/owner-keys.ts";
import type { SiteDefinition } from "../site/site.ts";
import type { SiteCourier } from "../wire/courier.ts";
import { checkSecrets } from "./basics.ts";

type Kind = "payment provider" | "courier" | "tax provider" | "invoice provider";

/**
 * What is wrong with the names of a provider by another author. It gets the values of its
 * secrets, so they begin with its own name: it can't ask for the key of another company, or for one
 * of Pakshi's.
 */
export function checkProvider(
  id: string,
  secrets: readonly string[],
  kind: Kind,
): readonly string[] {
  if (!/^[a-z][a-z0-9]*$/u.test(id))
    return [`"${id}" can't be the id of a ${kind}. Use small letters and digits.`];
  const start = `${id.toUpperCase()}_`;
  const taken = [
    ...ownBindings,
    ...googleKeys,
    ...Object.values(paymentCompanies).flatMap(({ keys }) => keys),
  ];
  if (id === "pakshi" || taken.some((name) => name.startsWith(start)))
    return [`"${id}" can't be the id of a ${kind}, because Pakshi uses it itself.`];
  return [
    ...checkSecrets({ secrets }),
    ...secrets
      .filter((name) => !name.startsWith(start))
      .map(
        (name) => `${name} can't be a secret of the ${kind} "${id}". Begin its name with ${start}.`,
      ),
  ];
}

/** The field that says in which currency somebody gets prices. */
export function checkCurrencyFrom({
  accounts,
  payments,
}: Pick<SiteDefinition, "accounts" | "payments">): readonly string[] {
  const { currencies = {}, currencyFrom: name } = payments ?? {};
  if (name === undefined) return [];
  const field = accounts?.fields[name];
  if (field?.kind !== "select" || field.many)
    return [
      `payments.currencyFrom names "${name}", and accounts has no field.select() with this name that takes one answer.`,
    ];
  return field.options
    .filter((option) => !Object.hasOwn(currencies, option))
    .map(
      (option) =>
        `accounts.${name} has the option "${option}", and the site doesn't collect it. Each option of payments.currencyFrom has to be in payments.currencies.`,
    );
}

/** The same for all that a site brings, before the Runtime gives one of them a key. */
export function checkProviders({
  format,
  payments,
  shop,
  secrets,
}: Pick<SiteDefinition, "format" | "payments" | "shop" | "secrets">): readonly string[] {
  if (format < 7 && Object.keys(shop?.taxProviders ?? {}).length)
    return ["Tax providers need site format 7 or later. Rebuild the site."];
  const check = (kind: Kind, all: Readonly<Record<string, Pick<SiteCourier, "secrets">>> = {}) =>
    Object.entries(all).flatMap(([id, provider]) => {
      const names = Object.keys(provider.secrets);
      return [
        ...checkProvider(id, names, kind),
        ...names
          .filter((name) => secrets.includes(name))
          .map(
            (name) =>
              `${name} is a secret of the ${kind} "${id}", and Pakshi keeps it from the site's code. Take it out of secrets.`,
          ),
      ];
    });
  const invoice = payments?.invoiceProvider;
  const taken = (id: string) =>
    Object.hasOwn(payments?.providers ?? {}, id) || Object.hasOwn(shop?.couriers ?? {}, id);
  return [
    ...check("invoice provider", invoice && { [invoice.id]: invoice }),
    ...(invoice && (taken(invoice.id) || Object.hasOwn(shop?.taxProviders ?? {}, invoice.id))
      ? [`The invoice provider "${invoice.id}" needs a name of its own.`]
      : []),
    ...check("payment provider", payments?.providers),
    ...check("courier", shop?.couriers),
    ...check("tax provider", shop?.taxProviders),
    ...Object.keys(shop?.taxProviders ?? {})
      .filter(taken)
      .map((id) => `The tax provider "${id}" needs a name of its own.`),
    ...Object.keys(shop?.couriers ?? {})
      .filter((id) => Object.hasOwn(payments?.providers ?? {}, id))
      .map((id) => `"${id}" is a payment provider and a courier. Each needs a name of its own.`),
  ];
}
