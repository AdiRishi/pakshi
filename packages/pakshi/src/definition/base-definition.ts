import {
  shopCollections,
  shopCurrency,
  siteFormat,
  type SiteDefinition as Definition,
  withOwnLabels,
} from "@repo/definition";

import { modulesDefinition } from "./added-module.ts";
import { collectionDefinitions, fieldDefinitions } from "./collection-definitions.ts";
import { partsOfCourier } from "./courier.ts";
import type { ExtensionParts } from "./extension-parts.ts";
import { paymentsDefinition } from "./payment-provider.ts";
import type { SiteDefinition } from "./site-definition.ts";

function shopDefinition({
  couriers = [],
  taxProviders = [],
  fields,
  ...shop
}: NonNullable<SiteDefinition["shop"]>) {
  const ids = new Set<string>();
  for (const { id } of taxProviders) {
    if (ids.has(id)) throw new Error(`There are two tax providers named "${id}".`);
    ids.add(id);
  }
  const known = couriers.map(partsOfCourier).map(({ id, about }) => [id, about] as const);
  return {
    ...shop,
    fields: fieldDefinitions(fields),
    ...(taxProviders.length > 0 && {
      taxProviders: Object.fromEntries(taxProviders.map(({ id, about }) => [id, about])),
    }),
    ...(known.length > 0 && { couriers: Object.fromEntries(known) }),
  };
}

/** The definition as the Runtime reads it. Only the handlers are missing, which files add later. */
export function baseDefinition(
  site: SiteDefinition,
  extensions: readonly (readonly [key: string, ExtensionParts])[],
): Omit<Definition, "handlers"> {
  const {
    name,
    timeZone,
    languages,
    data,
    email,
    accounts,
    search,
    menus,
    modules,
    permissions,
    roles,
    studio,
    events,
    webhooks,
  } = site;
  for (const part of ["accounts", "shop"] as const) {
    const options = site[part];
    if (options && "staffScope" in options)
      throw new Error(
        `${part}.staffScope is not supported. Declare staffScope on records() in data.`,
      );
  }
  const shop = site.shop && shopDefinition(site.shop);
  const payments = site.payments && paymentsDefinition(site.payments);
  const currency = shopCurrency(payments);
  return {
    format: siteFormat,
    ...(site.turnstile !== undefined && { turnstile: site.turnstile }),
    ...(site.analytics && { analytics: site.analytics }),
    name,
    timeZone,
    languages,
    collections: withOwnLabels(
      Object.assign(
        collectionDefinitions(data, null),
        ...extensions.map(([, { data, id }]) => collectionDefinitions(data, id)),
        shop && currency !== undefined ? shopCollections(shop, studio?.names) : {},
      ),
    ),
    pages: { ...site.pages },
    secrets: [...new Set([...(site.secrets ?? []), ...(email?.provider?.secrets ?? [])])],
    ...((extensions.length > 0 || events) && {
      events: Object.fromEntries([
        ...Object.entries(events ?? {}).map(([event, fields]) => [
          event,
          { fields: fieldDefinitions(fields) },
        ]),
        ...extensions.flatMap(([key, { id, events }]) =>
          Object.entries(events).map(([event, fields]) => [
            `${key}.${event}`,
            { extension: id, fields: fieldDefinitions(fields, id) },
          ]),
        ),
      ]),
    }),
    ...(webhooks && {
      webhooks: Object.fromEntries(
        Object.entries(webhooks).map(([name, { events: heard = [] }]) => [
          name,
          { events: [...heard] },
        ]),
      ),
    }),
    ...(email && {
      email: {
        from: email.from,
        ...(email.archiveDays !== undefined && { archiveDays: email.archiveDays }),
        ...(email.provider && { provider: "site" }),
        ...(email.messages && { messages: email.messages }),
      },
    }),
    ...(accounts && {
      accounts: {
        join: accounts.join ?? "app",
        signInWith: accounts.signInWith ?? (accounts.join ? ["email"] : []),
        ...(accounts.required && { required: accounts.required }),
        fields: fieldDefinitions(accounts.fields),
      },
    }),
    ...(payments && { payments }),
    ...(shop && { shop }),
    ...(search && { search }),
    ...(menus && { menus }),
    ...(extensions.length && {
      extensions: extensions.map(([, { id, permissions = {} }]) => ({ id, permissions })),
    }),
    ...(modules && { modules: modulesDefinition(modules) }),
    ...(studio && { studio }),
    ...(permissions && { permissions }),
    // SAFETY: `checkDefinition` refuses a name that is no permission.
    ...(roles && { roles: roles as NonNullable<Definition["roles"]> }),
  };
}
