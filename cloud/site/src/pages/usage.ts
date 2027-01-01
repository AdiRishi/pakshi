import { usagePageSize } from "@repo/cloud-projects";
import type { UsageReport } from "@repo/definition/schema";
import { usageDays } from "@repo/definition/wire";
import { action, field, query } from "pakshi";

import { orNotFound, orRefuse, readProject, refusals } from "../command/answers";
import { openAsAdministrator } from "../people/people";
import { limitTo, openPlatform } from "../platform";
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
          previewChecks: reading.previewChecks,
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

export const openSiteUsage = query({
  signedIn: true,
  input: { name: field.text(), days },
  run: ({ account, input }) =>
    readProject(account, input.name, "site.read", async (project) => {
      const reports = await reportsFor([project], input.days);
      const report = reports.get(project.id);
      if (!report) return null;
      const build =
        project.liveBuildId && (await site.system.data.builds.get({ id: project.liveBuildId }));
      return {
        ...report,
        turnstile: build ? (build.turnstile?.map(({ operation }) => operation) ?? []) : [],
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
    const [reports, billing] = await Promise.all([
      reportsFor(items, days),
      cursor === null
        ? billingFor(actor.email, days).catch(() => "unavailable" as const)
        : Promise.resolve(null),
    ]);
    const current = await orNotFound(openAsAdministrator(account));
    return {
      billing: current.actor.email === actor.email ? billing : null,
      items: items.map(({ id, name, organization }) => ({
        name,
        organization: organization?.name ?? "",
        report: reports.get(id) ?? null,
      })),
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
