import type { SiteDefinition as Definition } from "@repo/definition";

import { collectionDefinitions, fieldDefinitions } from "./collection-definitions.ts";
import type { ExtensionParts } from "./extension-parts.ts";
import type { SiteDefinition } from "./site-definition.ts";

/** The definition as the Runtime reads it. Only the handlers are missing, which files add later. */
export function baseDefinition(
  site: SiteDefinition,
  extensions: readonly ExtensionParts[],
): Omit<Definition, "handlers"> {
  const { name, timeZone, languages, data, email, accounts, payments, shop, search } = site;
  return {
    name,
    timeZone,
    languages,
    collections: Object.assign(
      collectionDefinitions(data, null),
      ...extensions.map((extension) => collectionDefinitions(extension.data, extension.id)),
    ),
    pages: { ...site.pages },
    secrets: [...new Set([...(site.secrets ?? []), ...(email?.provider?.secrets ?? [])])],
    ...(email && {
      email: { from: email.from, ...(email.provider && { provider: "site" }) },
    }),
    ...(accounts && {
      accounts: {
        join: accounts.join,
        signInWith: accounts.signInWith ?? ["email"],
        fields: fieldDefinitions(accounts.fields),
      },
    }),
    ...(payments && {
      payments: {
        currencies: providerNames(payments.currencies),
        ...(payments.tax && { tax: payments.tax }),
      },
    }),
    ...(shop && { shop: { ...shop, fields: fieldDefinitions(shop.fields) } }),
    ...(search && { search }),
  };
}

type Currencies = NonNullable<SiteDefinition["payments"]>["currencies"];

const providerNames = (currencies: Currencies) =>
  Object.fromEntries(
    Object.entries(currencies).map(([currency, provider]) => [
      currency,
      provider instanceof Object ? `site:${provider.paymentProvider}` : provider,
    ]),
  );
