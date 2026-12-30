import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { mostEmailsADay } from "@repo/cloud-contract/limits";
import { action, field, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { deedAreas, kindsIn } from "../deeds/kinds";
import { listDeeds } from "../deeds/list";
import { limitAll, readLimits } from "../installation/limits";
import { findDifferences, writeDownAll } from "../installation/reconcile";
import { tellOwners } from "../installation/restores";
import { giveRuntime, tryRuntime } from "../installation/upgrades";
import { addFromCloudflare, writeDown } from "../installation/write-down";
import { openAsAdministrator, openForMaintenance } from "../people/people";
import { foundIn, openPlatform, sitesDomain } from "../platform";
import { readableSites } from "../projects/list";
import { followRecord } from "../projects/wanted";
import { site } from "../site";

// All of this is for administrators.

export const openInstallation = query({
  signedIn: true,
  run: async ({ account }) => {
    await orNotFound(openAsAdministrator(account));
    const { projects } = site.system.data;
    const online = { liveBuildId: { not: null }, takenOffline: false, dataGoesAt: null } as const;
    const [
      { items: versions },
      { items: restores },
      sites,
      live,
      troubled,
      sending,
      administrators,
      readable,
    ] = await Promise.all([
      site.system.data.runtimes.list({ orderBy: { storedAt: "desc" }, limit: 20 }),
      site.system.data.restores.list({ orderBy: { until: "desc" }, limit: 5 }),
      projects.count({ where: { dataGoesAt: null } }),
      projects.all({ where: online, orderBy: { name: "asc" } }),
      projects.all({ where: { trouble: { not: null } }, orderBy: { name: "asc" } }),
      readLimits(),
      site.system.data.administrators.count(),
      readableSites(account.id).then(({ ids }) => projects.all({ where: { id: { in: ids } } })),
    ]);
    const released = versions.filter(({ releasedAt }) => releasedAt !== null);
    const newest = released.toSorted(
      (a, b) => (b.releasedAt?.getTime() ?? 0) - (a.releasedAt?.getTime() ?? 0),
    )[0];
    return {
      sites,
      administrators,
      /** The sites whose own pages this administrator can open. Their role alone opens none. */
      readable: readable.map(({ name }) => name),
      online: live.map(({ name }) => name),
      sitesDomain: sitesDomain(),
      emailsFrom: installationSettings.email,
      domains: installationSettings.domains,
      signInWith: installationSettings.signInWith,
      versions: versions.map((version) => ({
        id: version.id,
        name: version.name,
        storedAt: version.storedAt,
        isForAll: version.id === newest?.id,
        isOlder: version.isOlder,
        isStopped: version.stopped,
        problem: version.problem,
        withIt: version.projectsWithIt,
        waiting: version.projectsWaiting,
        skipped: version.projectsSkipped,
        refusedBy: version.refusedBy,
      })),
      troubled: troubled.map(({ name, trouble, run }) => ({
        name,
        trouble: trouble ?? "",
        isWorking: run !== null,
      })),
      sending,
      restores: restores.map(({ id, from, until, toldAt }) => ({ id, from, until, toldAt })),
    };
  },
});

export const tryVersion = action({
  signedIn: true,
  input: { id: field.text(), site: field.text() },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      tryRuntime(await openAsAdministrator(account), input.id, input.site),
    ),
});

export const giveVersion = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => giveRuntime(await openAsAdministrator(account), input.id)),
});

export const limitAllEmails = action({
  signedIn: true,
  input: { emailsADay: field.number({ min: 1, max: mostEmailsADay }) },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => limitAll(await openAsAdministrator(account), input.emailsADay)),
});

/** What Cloudflare and the records don't agree about. It changes nothing. */
export const compareNow = action({
  signedIn: true,
  refusals,
  refresh: false,
  run: ({ account, refuse }) =>
    orRefuse(refuse, async () => {
      await openAsAdministrator(account);
      return { found: await findDifferences() };
    }),
});

/** Writes down what visitors get, for every site whose record says something else. */
export const repairAll = action({
  signedIn: true,
  refusals,
  run: ({ account, refuse }) =>
    orRefuse(refuse, async () => writeDownAll(await openAsAdministrator(account))),
});

/** Gives a site that Cloudflare has without a record to an organization. */
export const adoptSite = action({
  signedIn: true,
  input: { organization: field.text(), name: field.text(), id: field.text() },
  refusals,
  run: ({ input: { organization, ...found }, account, refuse }) =>
    orRefuse(refuse, async () =>
      addFromCloudflare(await openAsAdministrator(account), organization, found),
    ),
});

export const tellAll = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      await openAsAdministrator(account);
      const restore = await site.system.data.restores.get({ id: input.id });
      return restore ? { told: await tellOwners(restore) } : { told: 0 };
    }),
});

const one = { name: field.text() };

/** For a site whose record and Cloudflare say different things: its record says then what is there. */
export const keepLive = action({
  signedIn: true,
  input: one,
  refusals: { ...refusals, runtime_differs: "The Runtime doesn't match the live release." },
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const { id, name } = await openForMaintenance(account, input.name);
      const seen = foundIn(await openPlatform().findLive({ id, name }));
      if (seen.mismatched) return refuse("runtime_differs");
      await writeDown({ id, name }, seen);
    }),
});

/** The other way round: Cloudflare gets what the record says. */
export const bringInLine = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => followRecord(await openForMaintenance(account, input.name))),
});

export const readDeeds = query({
  signedIn: true,
  input: {
    search: field.text({ optional: true }),
    area: field.select({ options: deedAreas, optional: true }),
    organization: field.text({ optional: true }),
    cursor: field.text({ optional: true }),
  },
  run: async ({ input: { search, area, organization, cursor }, account }) => {
    await orNotFound(openAsAdministrator(account));
    return listDeeds(
      {
        ...(area !== null && { what: { in: kindsIn(area) } }),
        ...(organization !== null && { organization }),
      },
      cursor,
      search,
    );
  },
});
