import { Hostname } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { connectDomain, disconnectDomain } from "./account/directory.ts";
import { findTexts } from "./account/dns.ts";
import {
  checkHostnameAgain,
  createHostname,
  type CustomHostname,
  deleteHostname,
  findHostname,
} from "./account/hostnames.ts";
import { claimDomain, hasDomain, listOwnDomains, releaseDomain } from "./claims.ts";
import { lookAt } from "./deploy/look.ts";
import { holding } from "./lease.ts";
import { ProjectRefused } from "./outcome.ts";
import { Platform, type Project } from "./platform.ts";
import { reconcileWidgets } from "./turnstile.ts";

const checkHostname = Effect.fnUntraced(function* (hostname: string) {
  yield* Schema.decodeEffect(Hostname)(hostname).pipe(
    Effect.mapError(({ message }) => new ProjectRefused({ reason: `${message}.` })),
  );
  const { sitesDomain } = yield* Platform;
  if (`.${hostname}`.endsWith(`.${sitesDomain}`))
    return yield* new ProjectRefused({
      reason: `${hostname} belongs to Pakshi Cloud. Use your own.`,
    });
});

/** A hostname that somebody says is theirs. */
export interface ClaimedDomain {
  readonly hostname: string;
  /** A random text that this project alone has for it, always the same one. */
  readonly proof: string;
}

/**
 * What the owner of a hostname sets in their DNS. The TXT record proves that it is theirs, and says
 * it for this project only: without it, another project could take over a domain whose owner has
 * left Pakshi Cloud and still points it here.
 */
export const domainRecords = Effect.fn("domainRecords")(function* (
  project: Project,
  { hostname, proof }: ClaimedDomain,
) {
  yield* checkHostname(hostname);
  const { sitesDomain } = yield* Platform;
  return {
    proof: { type: "TXT", name: `_pakshi.${hostname}`, value: `pakshi-project=${proof}` },
    address: { type: "CNAME", name: hostname, value: `${project.name}.${sitesDomain}` },
  } as const;
});

/** The zone takes 50,000 for all projects, and each one above the first 100 costs money. */
const mostDomains = 10;

const isReady = ({ status, ssl }: CustomHostname) =>
  status === "active" && ssl?.status === "active";
/** Visitors get here. For a domain that was ready, Cloudflare only makes the next certificate. */
const isRenewing = ({ status, ssl }: CustomHostname) =>
  status === "active" && !!ssl?.status.startsWith("pending_");
/** Cloudflare has stopped looking whether the DNS leads here. */
const isAsleep = ({ status, ssl }: CustomHostname) =>
  status === "moved" || status === "deleted" || !!ssl?.status.endsWith("_timed_out");
const problemOf = ({ verification_errors: errors, ssl }: CustomHostname) =>
  [...(errors ?? []), ...(ssl?.validation_errors ?? []).map(({ message }) => message)].join(" ") ||
  null;

/**
 * Brings a customer's own hostname one step further, and says how far it is. Asking again does no
 * harm. It works for visitors at `ready`, and never before its owner has proven that it is theirs.
 */
export const setDomain = Effect.fn("setDomain")(function* (
  project: Project,
  domain: ClaimedDomain,
) {
  const { hostname } = domain;
  const records = yield* domainRecords(project, domain);
  const { domainsZone } = yield* Platform;
  if (domainsZone === null)
    return yield* new ProjectRefused({
      reason: "This installation of Pakshi Cloud takes no domains of its customers.",
    });
  const connect = Effect.gen(function* () {
    // Without a Runtime, nothing in Cloudflare says that this project has its name.
    const { runtime } = yield* lookAt(project);
    if (!runtime)
      return yield* new ProjectRefused({
        reason: "Deploy the site first. Before that, a domain would lead to nothing.",
      });
    const isOurs = yield* hasDomain(project, hostname);
    if (isOurs === null) {
      const others = yield* listOwnDomains(project);
      if (others.length >= mostDomains)
        return yield* new ProjectRefused({
          reason: `This project has ${others.length} domains, and Pakshi Cloud takes ${mostDomains}. Remove one first.`,
        });
      if (!(yield* findTexts(records.proof.name)).includes(records.proof.value))
        return { state: "unproven", records, problem: null, isRenewing: false } as const;
    }
    if (isOurs === false || !(yield* claimDomain(project, hostname)))
      return yield* new ProjectRefused({
        reason: `${hostname} is connected to another project. Remove it there first.`,
      });
    if (!runtime.config.turnstile) yield* connectDomain(hostname, project.name);
    const known = yield* findHostname(domainsZone, hostname);
    const found =
      known && !isAsleep(known)
        ? known
        : yield* known
            ? checkHostnameAgain(domainsZone, known)
            : createHostname(domainsZone, hostname);
    if (runtime.config.turnstile) {
      if (isReady(found)) {
        yield* reconcileWidgets(project, [hostname]);
        yield* connectDomain(hostname, project.name);
      } else if (!isRenewing(found)) yield* reconcileWidgets(project, [], hostname);
    }
    return {
      state: isReady(found) ? "ready" : "waiting",
      records,
      problem: problemOf(found),
      isRenewing: isRenewing(found),
    } as const;
  });
  return yield* holding(project, connect);
});

export const prepareProtectedDomains = Effect.fnUntraced(function* (project: Project) {
  const { domainsZone } = yield* Platform;
  const ready: string[] = [];
  if (domainsZone) {
    for (const hostname of yield* listOwnDomains(project)) {
      const found = yield* findHostname(domainsZone, hostname);
      if (found && isReady(found)) ready.push(hostname);
      else if (!found || !isRenewing(found)) yield* reconcileWidgets(project, [], hostname);
    }
  }
  yield* reconcileWidgets(project, ready);
});

/** The domain itself first, because that works at once. The claim says that there is one to delete. */
const disconnect = Effect.fnUntraced(function* (project: Project, hostname: string) {
  const { domainsZone } = yield* Platform;
  const found = domainsZone === null ? null : yield* findHostname(domainsZone, hostname);
  if (domainsZone !== null && found) yield* deleteHostname(domainsZone, found);
  yield* disconnectDomain(hostname);
  yield* reconcileWidgets(project, [], hostname);
  yield* releaseDomain(project, hostname);
});

/** Nobody finds the project at this hostname any more. `found` is `false` if it wasn't the project's. */
export const removeDomain = Effect.fn("removeDomain")(function* (
  project: Project,
  hostname: string,
) {
  yield* checkHostname(hostname);
  const remove = Effect.gen(function* () {
    if (!(yield* hasDomain(project, hostname))) return { found: false };
    yield* disconnect(project, hostname);
    return { found: true };
  });
  return yield* holding(project, remove);
});

/** For the deletion of a project, which already holds it. */
export const removeAllDomains = Effect.fn("removeAllDomains")(function* (project: Project) {
  for (const hostname of yield* listOwnDomains(project)) yield* disconnect(project, hostname);
});
