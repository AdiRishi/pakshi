import type { Needs, SiteLook } from "@repo/definition";
import {
  checkAudiences,
  checkDefinition,
  checkPermissions,
  checkProviders,
} from "@repo/definition/check";
import type { TextFile } from "@repo/definition/texts";
import { invoiceAuthority } from "@repo/definition/wire";
import { type Collections, writeMoneyIn } from "@repo/module/site";

import { callerOf } from "./calling/calls.ts";
import { secretsOf } from "./calling/secrets.ts";
import { clientOf } from "./client.ts";
import { modulePages } from "./definition/added-module.ts";
import { baseDefinition } from "./definition/base-definition.ts";
import { partsOfCourier } from "./definition/courier.ts";
import { checkEventNames, partsOf } from "./definition/extension-parts.ts";
import type { Check, Missing, SearchMap, Whole, Written } from "./definition/mistakes.ts";
import { ownProviders } from "./definition/payment-provider.ts";
import type { SiteDefinition } from "./definition/site-definition.ts";
import { signInPath } from "./features/accounts.ts";
import { eventsOf } from "./handlers/emit.ts";
import { addWebhooks } from "./handlers/outgoing.ts";
import { addCompany, addProvider } from "./handlers/providers.ts";
import { HandlerRegistry } from "./handlers/registry.ts";
import type { Scope } from "./scope.ts";
import type { Site, System } from "./site.ts";

/** A site's definition narrows method arguments and decides which features are available. */
export type ClientParts<T> = {
  [K in keyof T & string]: T[K] extends (...args: never[]) => infer R
    ? (...args: never[]) => R
    : T[K] extends object
      ? object
      : T[K];
};
type BuiltSite = ClientParts<Site<SiteDefinition>> & {
  system: ClientParts<System<SiteDefinition>>;
};

/** Describes the whole site, and returns the client that all your server code uses. Export it from `src/site.ts`. */
export function defineSite<const S extends Written, const D extends Collections>(
  definition: Check<S> &
    Missing<S> & { data?: D; search?: SearchMap<D> & NonNullable<SiteDefinition["search"]> },
): Site<Whole<S>>;
export function defineSite(written: Written): BuiltSite {
  const site = whole(written);
  const extensions = Object.entries(site.extensions ?? {}).map(
    ([key, extension]) => [key, partsOf(extension)] as const,
  );
  checkEventNames(
    Object.keys(site.events ?? {}),
    extensions.map(([key]) => key),
  );
  const definition = baseDefinition(site, extensions);
  const problems = [...checkDefinition(definition), ...checkProviders(definition)];
  if (problems.length) throw new Error(problems.join("\n"));
  writeMoneyIn(site.languages[0]);

  const registry = new HandlerRegistry();
  registry.listed.pages.push(...modulePages(site.modules ?? {}));
  if (site.email?.provider)
    addProvider(registry, {
      name: "email.send",
      secrets: site.email.provider.secrets,
      run: site.email.provider.send,
    });
  if (site.payments)
    for (const { id, answer } of ownProviders(site.payments))
      addCompany(registry, `payments.${id}`, answer);
  const invoice = site.payments?.invoiceProvider;
  if (invoice) addCompany(registry, invoiceAuthority(invoice.about), invoice.answer);
  for (const { id, answer } of (site.shop?.couriers ?? []).map(partsOfCourier))
    addCompany(registry, `courier.${id}`, answer);
  for (const { id, answer } of site.shop?.taxProviders ?? [])
    addCompany(registry, `tax.${id}`, answer);
  const scopeOf = (extension: string | null, actor: Scope["actor"]): Scope => ({
    actor,
    extension,
    definition,
    ask: callerOf({ extension, actor, signInPath: signInPath(definition) }),
  });
  const scopesOf = (extension: string | null) => ({
    visitor: scopeOf(extension, "visitor"),
    business: scopeOf(extension, "business"),
  });
  addWebhooks(scopeOf(null, "business"), registry, site.webhooks ?? {});
  const describe = eventsOf(site.events ?? {}, null);
  const own = clientOf(scopesOf(null), Object.keys(site.data), registry, describe);
  const client = Object.assign(own, {
    secrets: secretsOf(site.secrets ?? []),
    extensions: Object.fromEntries(
      extensions.map(([key, extension]) => {
        const { id, data, events } = extension;
        const emit = eventsOf(events, { key, id });
        const scoped = clientOf(scopesOf(id), Object.keys(data), registry, emit);
        return [key, extension.setup(scoped)] as const;
      }),
    ),
  });
  defined.set(client, {
    definition,
    registry,
    sitemap: site.sitemap ?? [],
    beforeRequest: site.beforeRequest,
  });
  return client;
}

/** The types ask for these four, and code that isn't type-checked gets the same sentence. */
function whole({ name, timeZone, languages, data, ...rest }: Written): SiteDefinition {
  if (name === undefined || timeZone === undefined || languages === undefined || data === undefined)
    throw new Error("defineSite needs name, timeZone, languages and data.");
  return { ...rest, name, timeZone, languages, data };
}

const defined = new WeakMap<object, Defined>();
interface Defined {
  readonly sitemap: readonly string[];
  readonly beforeRequest: SiteDefinition["beforeRequest"];
  readonly definition: Scope["definition"];
  readonly registry: HandlerRegistry;
}

/** Anything that `defineSite` returned, whatever is in its definition. */
export type AnySite = Pick<Site<SiteDefinition>, "now">;

/** The site's own sentences, by the path of their file, such as "/src/texts/fr.json". */
export interface FilesOfTexts {
  readonly [path: string]: TextFile;
}
const languageOf = (path: string) => path.replace(/^.*\/|\.json$/gu, "");

/** The metadata of each Studio page, keyed by file path or by the name in its module. */
export interface StudioFiles {
  readonly [name: string]: {
    readonly label: string | { readonly en: string; readonly fr: string };
    readonly needs: Needs;
  };
}

/** The definition of a site with its texts and the names of its handlers, and those handlers. */
export function partsOfSite(
  site: AnySite,
  files: FilesOfTexts = {},
  look: SiteLook = {},
  studio: StudioFiles = {},
) {
  const parts = defined.get(site);
  if (!parts) throw new Error("src/site.ts must export the site that defineSite returns.");
  const { definition, registry } = parts;
  const texts = Object.fromEntries(
    Object.entries(files).map(([path, own]) => [languageOf(path), own]),
  );
  const isChanged = Object.keys(texts).length > 0;
  const { audiences, ...listed } = registry.listed;
  const built = {
    ...definition,
    handlers: {
      ...listed,
      ...(audiences.length && { audiences }),
      ...(registry.webhooks.size && { webhooks: [...registry.webhooks.keys()] }),
      pages: [
        ...listed.pages,
        ...Object.entries(studio).map(([file, { label, needs }]) => ({
          name: file.replace(/^.*\/|\.[^.]+$/gu, ""),
          label,
          needs,
        })),
      ],
    },
    ...(isChanged && { texts }),
    ...(Object.keys(look).length > 0 && { look }),
  };
  const problems = [...checkPermissions(built), ...checkAudiences(built)];
  if (problems.length) throw new Error(problems.join("\n"));
  return { ...parts, definition: built };
}
