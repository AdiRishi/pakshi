import {
  shopCollections,
  shopCurrency,
  siteFormat,
  type SiteDefinition as Definition,
} from "@repo/definition";

import { collectionDefinitions, fieldDefinitions } from "./collection-definitions.ts";
import type { ExtensionParts } from "./extension-parts.ts";
import type { SiteDefinition } from "./site-definition.ts";

/** The definition as the Runtime reads it. Only the handlers are missing, which files add later. */
export function baseDefinition(
  site: SiteDefinition,
  extensions: readonly (readonly [key: string, ExtensionParts])[],
): Omit<Definition, "handlers"> {
  const { name, timeZone, languages, data, email, accounts, search } = site;
  const payments = site.payments && {
    currencies: providerNames(site.payments.currencies),
    ...(site.payments.tax && { tax: site.payments.tax }),
  };
  const shop = site.shop && { ...site.shop, fields: fieldDefinitions(site.shop.fields) };
  const currency = shopCurrency(payments);
  return {
    format: siteFormat,
    name,
    timeZone,
    languages,
    collections: Object.assign(
      collectionDefinitions(data, null),
      ...extensions.map(([, { data, id }]) => collectionDefinitions(data, id)),
      shop && currency !== undefined ? shopCollections(shop, currency) : {},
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
    ...(payments && { payments }),
    ...(shop && { shop }),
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
