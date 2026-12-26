import { fileURLToPath } from "node:url";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { workerCompatibility } from "@repo/definition/hosting";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isProduction } from "./stage.ts";

const settings = Config.all({
  /** Written down, so that nobody deploys into the account that they are signed in to by chance. */
  account: Config.String("CLOUDFLARE_ACCOUNT_ID"),
  /**
   * Starts the name of everything, also of each project's data. The longest is that of a search
   * index, which can have 64 characters with the project's ID in it.
   */
  prefix: Config.schema(
    Schema.String.check(
      Schema.isMaxLength(17),
      Schema.isPattern(/^[a-z0-9]+$/u, {
        message:
          "CLOUD_NAME can only have small letters and digits. With a hyphen, the data of `acme-test` would look like that of `acme` in the same account",
      }),
    ),
    "CLOUD_NAME",
  ),
  /** Projects are at `<name>.<domain>`. */
  sitesDomain: Config.String("SITES_DOMAIN"),
  /** Another registrable domain. A site must never be "the same site" as Studio for a browser. */
  studioDomain: Config.String("STUDIO_DOMAIN"),
  /**
   * Lets the engine change what the projects have, and can delete all of them. In Cloudflare's
   * dashboard, it needs these permissions for the account, each to edit: Workers Scripts, Workers R2
   * Storage, Vectorize and Artifacts. For the domains of customers, it also needs SSL and Certificates
   * for the zone of `SITES_DOMAIN`. Give it nothing else, and keep it nowhere else.
   */
  token: Config.Redacted("ENGINE_TOKEN"),
  /** The address that all projects send from. Cloudflare Email Service has to know its domain. */
  emailAddress: Config.String("EMAIL_ADDRESS"),
  /** The zones of the two domains, if these are subdomains of a zone. */
  sitesZone: Config.option(Config.String("SITES_ZONE")),
  studioZone: Config.option(Config.String("STUDIO_ZONE")),
  emailsADay: Config.Int("EMAILS_A_DAY").pipe(Config.withDefault(1000)),
});

/** What holds the projects. Without it they are gone, and their databases go with `runtimes`. */
const createHolders = (prefix: string) =>
  Effect.gen(function* () {
    const namespace = (id: string, name: string) =>
      Cloudflare.WorkersForPlatforms.DispatchNamespace(id, { name: `${prefix}-${name}` });
    return {
      sites: yield* namespace("Sites", "sites"),
      runtimes: yield* namespace("Runtimes", "runtimes"),
      siteCandidates: yield* namespace("SiteCandidates", "site-candidates"),
      previews: yield* namespace("Previews", "previews"),
      directory: yield* Cloudflare.KV.Namespace("Directory", { title: `${prefix}-directory` }),
      builds: yield* Cloudflare.R2.Bucket("Builds", {
        name: `${prefix}-builds`,
        forceDestroy: !(yield* isProduction),
      }),
    };
  });

/** Sends every address below a domain to the edge. The zone has to be in the account. */
const route = Effect.fnUntraced(function* (id: string, domain: string, zoneName: string) {
  const { zoneId } = Cloudflare.Zone.Zone.lookup({ name: zoneName });
  // Cloudflare only runs a route for a name that has a proxied record. Nothing answers at this one.
  yield* Cloudflare.DNS.Record(id, {
    zoneId,
    name: `*.${domain}`,
    type: "AAAA",
    content: "100::",
    proxied: true,
  });
  return { pattern: `*.${domain}/*`, zoneName };
});

const isWithin = (domain: string, other: string) => `.${domain}`.endsWith(`.${other}`);

/** A browser tells sites apart by their registrable domain, which is a zone. */
const checkDomains = Effect.fnUntraced(function* (zones: {
  readonly sitesDomain: string;
  readonly studioDomain: string;
  readonly sitesZone: string;
  readonly studioZone: string;
}) {
  const { sitesDomain, studioDomain, sitesZone, studioZone } = zones;
  if (isWithin(sitesDomain, studioDomain) || isWithin(studioDomain, sitesDomain))
    return yield* Effect.die(new Error("SITES_DOMAIN and STUDIO_DOMAIN can't be in each other."));
  if (sitesZone === studioZone && (yield* isProduction))
    return yield* Effect.die(
      new Error(
        `In production, SITES_DOMAIN and STUDIO_DOMAIN can't both be in ${sitesZone}. A site could then send requests as the staff of another one.`,
      ),
    );
});

/**
 * Lets the edge answer for the domains of customers, with Cloudflare for SaaS. Its route takes every
 * hostname that leads into the zone, so the zone can't have anything else.
 */
const takeDomains = Effect.fnUntraced(function* (zoneName: string) {
  const { zoneId } = Cloudflare.Zone.Zone.lookup({ name: zoneName });
  const record = yield* Cloudflare.DNS.Record("DomainsAddress", {
    zoneId,
    // No project can have a name with two hyphens.
    name: `customers--domains.${zoneName}`,
    type: "AAAA",
    content: "100::",
    proxied: true,
  });
  yield* Cloudflare.CustomHostname.FallbackOrigin("Domains", { zoneId, origin: record.name });
  return { zoneId, routes: [{ pattern: "*/*", zoneName }] };
});

const compatibility = {
  date: workerCompatibility.compatibilityDate,
  flags: workerCompatibility.compatibilityFlags,
};

/** What all projects of one Pakshi Cloud share. The projects themselves come from `converge`. */
export const cloud = Effect.gen(function* () {
  const { account, prefix, token, emailAddress, emailsADay, ...domains } = yield* settings;
  const { sitesDomain, studioDomain } = domains;
  const sitesZone = Option.getOrElse(domains.sitesZone, () => sitesDomain);
  const studioZone = Option.getOrElse(domains.studioZone, () => studioDomain);
  yield* checkDomains({ sitesDomain, studioDomain, sitesZone, studioZone });
  const { accountId } = yield* yield* Cloudflare.CloudflareEnvironment;
  if (accountId !== account)
    return yield* Effect.die(
      new Error(`You are signed in to the account ${accountId}, and not to ${account}.`),
    );

  const { sites, runtimes, siteCandidates, previews, directory, builds } = yield* createHolders(
    prefix,
  ).pipe(Alchemy.RemovalPolicy.protect(isProduction));
  const ofCustomers = sitesZone === sitesDomain ? yield* takeDomains(sitesZone) : null;
  const edge = yield* Cloudflare.Worker("Edge", {
    name: `${prefix}-edge`,
    main: fileURLToPath(new URL("../../edge/src/worker.ts", import.meta.url)),
    compatibility,
    observability: { enabled: true },
    workersDev: false,
    routes: [
      yield* route("SitesAddress", sitesDomain, sitesZone),
      yield* route("StudioAddress", studioDomain, studioZone),
      ...(ofCustomers?.routes ?? []),
    ],
    env: {
      INSTALLATION: prefix,
      SITES: sites,
      RUNTIMES: runtimes,
      SITE_CANDIDATES: siteCandidates,
      PREVIEWS: previews,
      DIRECTORY: directory,
      BUILDS: builds,
      WORKFLOWS: Cloudflare.Workflow("ProjectWorkflow", { workflowName: `${prefix}-workflows` }),
      EMAIL: Cloudflare.Email.SendEmail("EMAIL", { allowedSenderAddresses: [emailAddress] }),
      USAGE: Cloudflare.DurableObject("Usage"),
      SITES_DOMAIN: sitesDomain,
      STUDIO_DOMAIN: studioDomain,
      EMAIL_ADDRESS: emailAddress,
      EMAILS_A_DAY: emailsADay,
    },
  });
  /** `Installation` in `cloud/projects`. */
  const installation = {
    prefix,
    edge: edge.workerName,
    sites: sites.name,
    runtimes: runtimes.name,
    siteCandidates: siteCandidates.name,
    previews: previews.name,
    directory: directory.namespaceId,
    builds: builds.bucketName,
    sitesDomain,
    studioDomain,
    domainsZone: ofCustomers?.zoneId ?? null,
  };
  yield* Cloudflare.Worker("Engine", {
    name: `${prefix}-engine`,
    main: fileURLToPath(new URL("../../engine/src/worker.ts", import.meta.url)),
    compatibility,
    observability: { enabled: true },
    // Only a Worker of this account that is bound to it can reach it.
    workersDev: false,
    /** The Runtime for the projects. The engine stores it once somebody asks which there are. */
    assets: fileURLToPath(new URL("../../engine/dist/runtime", import.meta.url)),
    env: {
      INSTALLATION: installation,
      ACCOUNT: account,
      TOKEN: token,
      BUILDS: builds,
      DIRECTORY: directory,
    },
  });
  return installation;
});
