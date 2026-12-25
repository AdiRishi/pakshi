import { type SiteDefinition as Definition, siteFormat } from "@repo/definition";

import { collectionDefinitions, fieldDefinitions } from "./collection-definitions.ts";
import type { ExtensionParts } from "./extension-parts.ts";
import type { SiteDefinition } from "./site-definition.ts";

/** The definition as the Runtime reads it. Only the handlers are missing, which files add later. */
export function baseDefinition(
  site: SiteDefinition,
  extensions: readonly (readonly [key: string, ExtensionParts])[],
): Omit<Definition, "handlers"> {
  const { name, timeZone, languages, data, email, accounts, payments, shop, search } = site;
  return {
    format: siteFormat,
    name,
    timeZone,
    languages,
    collections: Object.assign(
      collectionDefinitions(data, null),
      ...extensions.map(([, { data, id }]) => collectionDefinitions(data, id)),
    ),
    pages: { ...site.pages },
    secrets: [...new Set([...(site.secrets ?? []), ...(email?.provider?.secrets ?? [])])],
    ...(extensions.length > 0 && {
      extensionEvents: Object.fromEntries(
        extensions.flatMap(([key, { id, events }]) =>
          Object.entries(events).map(([event, fields]) => [
            `${key}.${event}`,
            { extension: id, fields: fieldDefinitions(fields, id) },
          ]),
        ),
      ),
    }),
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
