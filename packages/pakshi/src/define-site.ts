import type { Needs, SiteLook } from "@repo/definition";
import { checkDefinition } from "@repo/definition/check";
import type { TextFile } from "@repo/definition/texts";
import { writeMoneyIn } from "@repo/module/site";

import { callerOf } from "./calling/calls.ts";
import { secretsOf } from "./calling/secrets.ts";
import { clientOf, type Scopes } from "./client.ts";
import { modulePages } from "./definition/added-module.ts";
import { baseDefinition } from "./definition/base-definition.ts";
import { partsOfCourier } from "./definition/courier.ts";
import {
  checkEventNames,
  checkExtensions,
  partsOf,
  type ExtensionParts,
} from "./definition/extension-parts.ts";
import type { Check, Missing, Whole, Written } from "./definition/mistakes.ts";
import { ownProviders } from "./definition/payment-provider.ts";
import type { SiteDefinition } from "./definition/site-definition.ts";
import { signInPath } from "./features/accounts.ts";
import { eventsOf } from "./handlers/emit.ts";
import { addWebhooks } from "./handlers/outgoing.ts";
import { addCompany, addProvider } from "./handlers/providers.ts";
import { HandlerRegistry } from "./handlers/registry.ts";
import type { Scope } from "./scope.ts";
import type { Site } from "./site.ts";

/** Describes the whole site, and returns the client that all your server code uses. Export it from `src/site.ts`. */
export function defineSite<const S extends Written>(
  definition: Check<S> & Missing<S>,
): Site<Whole<S>>;
export function defineSite(written: Written) {
  const site = whole(written);
  const extensions = Object.entries(site.extensions ?? {}).map(
    ([key, extension]) => [key, partsOf(extension)] as const,
  );
  checkExtensions(extensions.map(([, extension]) => extension));
  checkEventNames(
    Object.keys(site.events ?? {}),
    extensions.map(([key]) => key),
  );
  const definition = baseDefinition(site, extensions);
  const problems = checkDefinition(definition);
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
  for (const { id, answer } of (site.shop?.couriers ?? []).map(partsOfCourier))
    addCompany(registry, `courier.${id}`, answer);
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
      extensions.map(([key, extension]) => [
        key,
        extension.setup(ownClient(key, extension, scopesOf(extension.id), registry)),
      ]),
    ),
  });
  defined.set(client, {
    definition,
    registry,
    sitemap: site.sitemap ?? [],
    beforeRequest: site.beforeRequest,
  });
  // SAFETY: `Site` describes this client, narrowed to what this definition has.
  return client as never;
}

/** The types ask for these four, and code that isn't type-checked gets the same sentence. */
function whole({ name, timeZone, languages, data, ...rest }: Written): SiteDefinition {
  if (name === undefined || timeZone === undefined || languages === undefined || data === undefined)
    throw new Error("defineSite needs name, timeZone, languages and data.");
  return { ...rest, name, timeZone, languages, data };
}

const ownClient = (
  key: string,
  { id, data, events }: ExtensionParts,
  scopes: Scopes,
  registry: HandlerRegistry,
) =>
  // SAFETY: `defineExtension` typed this client from the same `data`, `needs` and `events`.
  clientOf(scopes, Object.keys(data), registry, eventsOf(events, { key, id })) as never;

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
  return {
    ...parts,
    definition: {
      ...definition,
      handlers: {
        ...registry.listed,
        pages: [
          ...registry.listed.pages,
          ...Object.entries(studio).map(([file, { label, needs }]) => ({
            name: file.replace(/^.*\/|\.[^.]+$/gu, ""),
            label,
            needs,
          })),
        ],
      },
      ...(isChanged && { texts }),
      ...(Object.keys(look).length > 0 && { look }),
    },
  };
}
