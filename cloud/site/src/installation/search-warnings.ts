import type { Engine } from "@repo/cloud-projects";

import { ignore } from "../data/refusals";
import { openPlatform } from "../platform";
import { findUsageOwners } from "../projects/ownership";
import { say } from "../say";
import { site } from "../site";
import { type Alert, notifyLimits } from "./limit-warnings";
type Snapshot = Awaited<ReturnType<Engine["searchWarnings"]>>;
async function activeAlerts({ sites, installation }: Snapshot) {
  const alerts = new Map<string, Alert>();
  const organizations = new Set<string>();
  if (installation)
    alerts.set("installation", { key: "installation", level: installation, label: "Installation" });
  if (!sites.length) return { alerts, organizations };
  const projects = await site.system.data.projects.all({
    where: { dataGoesAt: null, id: { in: sites.map(({ owner }) => owner.projectId) } },
    include: { organization: true },
  });
  const readings = new Map(sites.map((reading) => [reading.owner.projectId, reading]));
  const current = new Map(
    (await findUsageOwners(projects)).map((owner) => [owner.projectId, owner]),
  );
  for (const project of projects) {
    const reading = readings.get(project.id);
    const owner = current.get(project.id);
    if (
      !reading ||
      !owner ||
      owner.organizationId !== reading.owner.organizationId ||
      owner.ownership !== reading.owner.ownership ||
      owner.since.getTime() !== reading.owner.since.getTime()
    )
      continue;
    const { organizationId: organization } = owner;
    organizations.add(organization);
    if (reading.organization && project.organization) {
      const key = "organization:" + organization;
      const organizationName = project.organization.name;
      alerts.set(key, {
        key,
        level: reading.organization,
        organization,
        organizationName,
        label: organizationName,
      });
    }
    if (reading.site) {
      const key = "site:" + project.id;
      alerts.set(key, {
        key,
        level: reading.site,
        organization,
        projectName: project.name,
        label: "Site " + project.name,
      });
    }
  }
  return { alerts, organizations };
}

export async function warnAboutSearch() {
  const now = site.now();
  const { searchDigests } = site.system.data;
  for await (const old of searchDigests.all({ where: { until: { lte: now } } }))
    await searchDigests.delete(old.id, { forever: true }).catch(ignore("not_found"));
  const snapshot = await openPlatform().searchWarnings();
  const { alerts, organizations } = await activeAlerts(snapshot);
  if (!alerts.size || snapshot.until <= now.getTime()) return;

  await notifyLimits({
    topic: "search",
    period: "search.remote:" + snapshot.until,
    until: snapshot.until,
    alerts,
    organizations,
    async current(owned, batch) {
      const sites = snapshot.sites.filter(({ owner }) => owned.has(owner.organizationId));
      const current = await activeAlerts({ ...snapshot, sites });
      return current.organizations.size > 0 && batch.every(({ key }) => current.alerts.has(key));
    },
    subject: "Remote search",
    help: (
      operator,
    ) => `At the limit, hybrid search can still return local word matches. Semantic search needs a remote request for new results. Monthly counts reset on ${say(new Date(snapshot.until))}. A pause stays in place until the limit changes.

${operator ? "Review remote search limits under Installation." : "Ask the installation administrator to review the limits if you need more requests."}`,
  });
}
