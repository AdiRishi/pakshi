import { dayOf, firstOfMonth, hour, startOfDay } from "@repo/definition/time";

import { readPolicy } from "../projects/admission";
import { say } from "../say";
import { site } from "../site";
import { type Alert, notifyLimits } from "./limit-warnings";
import { inventory } from "./project-capacity";

type Report = Awaited<ReturnType<typeof inventory>>["report"];
type Site = Report["sites"][number];
const resources = {
  sites: "Sites across the installation",
  previews: "Previews across the installation",
  organization: "Sites in the organization",
  sitePreviews: "Active previews",
  previewHour: "Preview starts per hour",
  deployHour: "Deploy attempts per hour",
};

// At twelve owner messages per hour, a full pilot of 25 sites needs three sweeps with fresh budgets.
const retryFor = 3 * hour;

// The five-minute job covers sustained pressure. Minute throttles belong in live Usage.
export async function warnAboutProjects() {
  const { report, policy } = await inventory();
  const months = new Map<number, Map<string, Alert>>();
  function add(
    resource: keyof typeof resources,
    reading: Pick<Report["installation"], "warning" | "until">,
    project?: Site,
  ) {
    const level = reading.warning;
    const until = level === "paused" ? null : reading.until;
    if (!level) return;
    // An hourly window that crosses midnight on the first stays in its original digest.
    const at = until === null ? report.checked : until - hour;
    const monthEnd = startOfDay(firstOfMonth(dayOf(at, "UTC"), 1), "UTC");
    const alerts = months.get(monthEnd) ?? new Map<string, Alert>();
    months.set(monthEnd, alerts);
    const organization = project?.organizationId;
    const target = resource === "organization" ? undefined : project;
    const key = [resource, target?.id ?? organization ?? "installation", until].join(":");
    const ended = until !== null && until <= report.checked;
    if (ended && alerts.get(key)?.level === "spent") return;
    const label = [
      target?.name ?? project?.organization,
      resources[resource],
      until && (ended ? "window ended " : "resets ") + say(new Date(until)),
    ]
      .filter(Boolean)
      .join(" · ");
    alerts.set(key, {
      key,
      level,
      label,
      resource,
      ...(organization && project && { organization, organizationName: project.organization }),
      ...(target && { projectName: target.name }),
      ...(target &&
        until !== null && { window: { until, id: target.id, ownership: target.ownership, ended } }),
    });
  }
  add("sites", report.installation);
  add("previews", report.previews);
  for (const project of report.sites) {
    add("organization", project.owned, project);
    add("sitePreviews", project.sitePreviews, project);
    for (const resource of ["previewHour", "deployHour"] as const) {
      const reading = project[resource];
      if (!reading.carried || reading.warning === "paused") add(resource, reading, project);
    }
  }
  const ended = site.system.data.deeds.all({
    where: {
      warningUntil: { gt: new Date(report.checked - retryFor), lte: new Date(report.checked) },
    },
  });
  const byId = new Map(report.sites.map((project) => [project.id, project]));
  for await (const deed of ended) {
    if (
      !deed.warningSite ||
      !deed.warningUntil ||
      (deed.about !== "deployHour" && deed.about !== "previewHour")
    )
      continue;
    const project = byId.get(deed.warningSite.id);
    if (
      !project ||
      project.organizationId !== deed.organization ||
      project.ownership !== deed.warningSite.ownership
    )
      continue;
    const warning = deed.what === "limits.projects_spent" ? "spent" : "near";
    add(deed.about, { warning, until: deed.warningUntil.getTime() }, project);
  }
  if (!months.size || (await readPolicy())?.version !== policy?.version) return;
  for (const [monthEnd, alerts] of months) {
    const organizations = new Set<string>();
    for (const { organization } of alerts.values()) {
      if (organization) organizations.add(organization);
      else for (const project of report.sites) organizations.add(project.organizationId);
    }
    await notifyLimits({
      topic: "projects",
      period: "projects:" + monthEnd,
      until: monthEnd + hour + retryFor,
      alerts,
      organizations,
      async current(owned, batch) {
        if (
          !owned.intersection(organizations).size ||
          !batch.every((alert) => !alert.organization || owned.has(alert.organization))
        )
          return false;
        return (await readPolicy())?.version === policy?.version;
      },
      subject: "Site, preview and deployment limits",
      help: (operator) =>
        "Existing previews keep their expiry. Recovery and rollback are still available. End unused previews to free slots. " +
        (operator
          ? "Review the limits in Usage."
          : "Check Usage or ask the installation administrator to review the limits."),
    });
  }
}
