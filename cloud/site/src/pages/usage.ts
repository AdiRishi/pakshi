import { usagePageSize } from "@repo/cloud-projects";
import type { UsageReport } from "@repo/definition/schema";
import { usageDays } from "@repo/definition/wire";
import { field, query } from "pakshi";

import { orNotFound, readProject } from "../command/answers";
import { openAsAdministrator } from "../people/people";
import { openPlatform } from "../platform";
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
      return reports.get(project.id) ?? null;
    }),
});

export const openInstallationUsage = query({
  signedIn: true,
  input: { days, cursor: field.text({ optional: true }) },
  run: async ({ account, input: { days, cursor } }) => {
    await orNotFound(openAsAdministrator(account));
    const { items, nextCursor } = await site.system.data.projects.list({
      where: { dataGoesAt: null },
      orderBy: { name: "asc" },
      include: { organization: true },
      limit: usagePageSize,
      ...(cursor !== null && { cursor }),
    });
    const reports = await reportsFor(items, days);
    await orNotFound(openAsAdministrator(account));
    return {
      items: items.map(({ id, name, organization }) => ({
        name,
        organization: organization?.name ?? "",
        report: reports.get(id) ?? null,
      })),
      nextCursor,
    };
  },
});
