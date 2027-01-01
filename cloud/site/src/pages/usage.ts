import { Refused } from "@repo/cloud-contract";
import { trafficChoices, trafficProfiles } from "@repo/cloud-contract/traffic";
import { usagePageSize } from "@repo/cloud-projects";
import type { UsageReport } from "@repo/definition/schema";
import { startOfDay } from "@repo/definition/time";
import { usageDays } from "@repo/definition/wire";
import { action, field, query } from "pakshi";

import { orNotFound, orRefuse, readProject, refusals } from "../command/answers";
import { openAsAdministrator, openForMaintenance } from "../people/people";
import { authorize, hasChanged, save } from "../people/save";
import { foundIn, limitTo, openPlatform } from "../platform";
import { findUsageOwners } from "../projects/ownership";
import { site } from "../site";

const days = field.number({ min: 1, max: usageDays.maximum });
type Meter = (typeof UsageReport.Type.meters)[number];

function observation(value: Meter["today"]) {
  const { coverage, stale, observedAt, estimate } = value;
  return {
    coverage,
    stale,
    observedAt,
    quantity: "total" in value ? value.total : value.current,
    peak: "peak" in value ? value.peak : null,
    estimate: estimate && { amount: estimate.amount, currency: estimate.currency },
  };
}

async function reportsFor(projects: Parameters<typeof findUsageOwners>[0], days: number) {
  const owners = await findUsageOwners(projects);
  const reports = owners.length ? await openPlatform().readSiteUsage(owners, days) : [];
  const bySite = new Map(reports.map((reading) => [reading.projectId, reading]));
  return new Map(
    owners.map(({ projectId, since }) => {
      const reading = bySite.get(projectId);
      if (!reading) return [projectId, null];
      const { report, search } = reading;
      const { today, latestCompleted, previousCompleted } = report;
      return [
        projectId,
        {
          search,
          audio: reading.audio,
          mail: reading.mail,
          workflows: reading.workflows,
          storage: reading.storage,
          previewChecks: reading.previewChecks,
          previewStorage: reading.previewStorage,
          since: since.getTime(),
          readAt: today.until - 1,
          today: today.since,
          latest: latestCompleted.since,
          previous: previousCompleted.since,
          meters: report.meters.map((meter) => ({
            meter: meter.meter,
            label: meter.label,
            unit: meter.unit,
            aggregation: meter.aggregation,
            today: observation(meter.today),
            latest: observation(meter.latestCompleted),
            previous: observation(meter.previousCompleted),
          })),
        },
      ];
    }),
  );
}

async function trafficFor(names: readonly string[]) {
  const result = await openPlatform()
    .readTraffic(names)
    .catch(() => null);
  const reading = result?.status === "done" ? result : null;
  return {
    deployment: reading?.deployment ?? null,
    sites: new Map(reading?.sites.map((site) => [site.name, site])),
  };
}

export const openSiteUsage = query({
  signedIn: true,
  input: { name: field.text(), days },
  run: ({ account, input }) =>
    readProject(account, input.name, "site.read", async (project) => {
      const [reports, limits] = await Promise.all([
        reportsFor([project], input.days),
        trafficFor([project.name]),
      ]);
      const report = reports.get(project.id);
      if (!report) return null;
      const build =
        project.liveBuildId && (await site.system.data.builds.get({ id: project.liveBuildId }));
      const traffic = limits.sites.get(project.name);
      const since = report.since;
      return {
        ...report,
        turnstile: build ? (build.turnstile?.map(({ operation }) => operation) ?? []) : [],
        traffic: traffic
          ? {
              mode: traffic.mode,
              expires: traffic.expires,
              pending: traffic.pending,
              live: traffic.live && traffic.live.at >= since ? traffic.live : null,
              previews: traffic.previews && traffic.previews.at >= since ? traffic.previews : null,
            }
          : null,
      };
    }),
});

async function billingFor(email: string, days: number) {
  const report = await openPlatform().readBilling(email, days, false);
  if (!report) return null;
  const ids = report.cost.rows.flatMap(
    ({ allocation }) => allocation?.shares.map(({ projectId }) => projectId) ?? [],
  );
  const sites = ids.length
    ? await site.system.data.projects.all({ where: { id: { in: ids } } })
    : [];
  return { report, names: Object.fromEntries(sites.map(({ id, name }) => [id, name])) };
}

export const openInstallationUsage = query({
  signedIn: true,
  input: { days, cursor: field.text({ optional: true }) },
  run: async ({ account, input: { days, cursor } }) => {
    const { actor } = await orNotFound(openAsAdministrator(account));
    const { items, nextCursor } = await site.system.data.projects.list({
      where: { dataGoesAt: null },
      orderBy: { name: "asc" },
      include: { organization: true },
      limit: usagePageSize,
      ...(cursor !== null && { cursor }),
    });
    const [reports, { deployment, sites }, billing] = await Promise.all([
      reportsFor(items, days),
      trafficFor(items.map(({ name }) => name)),
      cursor === null
        ? billingFor(actor.email, days).catch(() => "unavailable" as const)
        : Promise.resolve(null),
    ]);
    const editors = new Set(
      [...sites.values()].flatMap(({ policy }) => (policy ? [policy.accountId] : [])),
    );
    const names = new Map(
      await Promise.all(
        Array.from(
          editors,
          async (id) => [id, (await site.system.accounts.get({ id }))?.email ?? id] as const,
        ),
      ),
    );
    const current = await orNotFound(openAsAdministrator(account));
    return {
      deployment,
      grant: current.right.id,
      billing: current.actor.email === actor.email ? billing : null,
      items: items.map(({ id, name, organization, ownership }) => {
        const traffic = sites.get(name) ?? null;
        return {
          ownership,
          traffic,
          editor: traffic?.policy ? (names.get(traffic.policy.accountId) ?? null) : null,
          name,
          organization: organization?.name ?? "",
          report: reports.get(id) ?? null,
        };
      }),
      nextCursor,
    };
  },
});

export const refreshBilling = action({
  signedIn: true,
  input: { days },
  refusals,
  run: ({ account, input, refuse }) =>
    orRefuse(refuse, async () => {
      const { actor } = await openAsAdministrator(account);
      await limitTo(5, "billing", account.id, "minute");
      const report = await openPlatform().readBilling(actor.email, input.days, true);
      await openAsAdministrator(account);
      if (!report)
        return refuse("refused", "The account owner hasn't enabled billing access for you.");
    }),
});

export const setTraffic = action({
  signedIn: true,
  input: {
    name: field.text(),
    grant: field.text(),
    ownership: field.number({ min: 0 }),
    revision: field.number({ min: 0 }),
    deployment: field.select({ options: trafficProfiles }),
    current: field.select({ options: [...trafficProfiles, "paused"] }),
    choice: field.select({ options: trafficChoices }),
    expires: field.date({ optional: true }),
    reason: field.text({ maxLength: 500 }),
  },
  refusals,
  run: ({ account, input, refuse }) =>
    orRefuse(refuse, async () => {
      const { name, ownership, grant, revision, deployment, current, choice } = input;
      const project = await openForMaintenance(account, name);
      if (project.right.id !== grant || project.ownership !== ownership || project.dataGoesAt)
        throw hasChanged();
      const reason = input.reason.trim();
      if (!reason) throw new Refused({ reason: "Give a reason for the change." });
      const expires = input.expires === null ? null : startOfDay(input.expires, "UTC");
      return foundIn(
        await openPlatform().changeTraffic(
          name,
          {
            revision,
            deployment,
            current,
            choice,
            expires,
            reason,
            accountId: account.id,
          },
          authorize(() => save(project, () => {})),
        ),
      );
    }),
});
