import { hashOf } from "@repo/cloud-contract";
import type { Engine, SearchWarning } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { ignore } from "../data/refusals";
import { listAdministrators, listOwners } from "../people/members";
import { openPlatform } from "../platform";
import { findUsageOwners } from "../projects/ownership";
import { say } from "../say";
import { consoleTitle, site } from "../site";

type Level = NonNullable<SearchWarning>;
type Alert = {
  key: string;
  level: Level;
  label: string;
  projectName?: string;
  organization?: string;
  organizationName?: string;
};

const status = {
  near: "at least 80% used",
  spent: "monthly limit reached",
  paused: "paused by the administrator",
};

async function activeAlerts({
  sites,
  installation,
}: Awaited<ReturnType<Engine["searchWarnings"]>>) {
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

const keyOf = ({ key, level }: Alert) => key + ":" + level;

// A burst can pass both thresholds between checks. One digest covers both.
const thresholds = (alert: Alert): Alert[] =>
  alert.level === "spent" ? [{ ...alert, level: "near" }, alert] : [alert];

async function recordActivity(alerts: Iterable<Alert>, until: number) {
  const { deeds } = site.system.data;
  for (const alert of Array.from(alerts).flatMap(thresholds)) {
    const id = hashOf("search.remote:" + until + ":" + keyOf(alert));
    if (await deeds.get({ id })) continue;
    const { level, projectName, organization, organizationName } = alert;
    // This belongs to installation history. A transfer must not reveal an earlier owner's warnings.
    await deeds
      .create(
        {
          by: consoleTitle,
          what: `limits.search_${level}`,
          projectName: projectName ?? null,
          organization: organization ?? null,
          organizationName: organizationName ?? null,
        },
        { id },
      )
      .catch(ignore("duplicate"));
  }
}

async function sendDigest(to: string, operator: boolean, alerts: readonly Alert[], until: number) {
  const { searchDigests } = site.system.data;
  const id = hashOf(`search.remote:${until}:${to}`);
  const previous = await searchDigests.get({ id });
  const queued = new Set(previous?.queued?.map(({ key }) => key));
  const due = alerts.filter((alert) => !queued.has(keyOf(alert)));
  if (!due.length) return;

  // A lost acknowledgement must retry the same queue key, even if more sites are now near the limit.
  const pending = previous?.pending ?? [];
  const retry = due.filter((alert) => pending.some(({ key }) => key === keyOf(alert)));
  const batch = retry.length ? retry : due;
  const keys = batch.map((alert) => ({ key: keyOf(alert) }));
  const digest =
    retry.length && previous
      ? previous
      : previous
        ? await searchDigests.update(previous, { pending: keys })
        : await searchDigests.create(
            { until: new Date(until), pending: keys, queued: null },
            { id },
          );
  const once = "search:" + hashOf(JSON.stringify([id, digest.pending]));
  const lines = batch.map((alert) => {
    const levels = thresholds(alert).filter((level) => !queued.has(keyOf(level)));
    for (const level of levels) queued.add(keyOf(level));
    return alert.label + " · " + levels.map(({ level }) => status[level]).join(", ");
  });
  const help = operator
    ? "Review remote search limits under Installation."
    : "Ask the installation administrator to review the limits if you need more requests.";
  try {
    await site.rateLimit("search-warnings", {
      times: 12,
      per: "hour",
      for: operator ? "operators" : "owners",
    });
    await site.system.email.send({
      to,
      once,
      subject: `Remote search on ${consoleTitle}`,
      text: `${lines.join("\n")}\n\nAt the limit, hybrid search can still return local word matches. Semantic search needs a remote request for new results. Monthly counts reset on ${say(new Date(until))}. A pause stays in place until the limit changes.\n\n${help}\n\n${site.url(operator ? "/installation/usage" : "/sites")}`,
    });
  } catch {
    return;
  }
  await searchDigests.update(digest, {
    queued: Array.from(queued, (key) => ({ key })),
    pending: null,
  });
}

export async function warnAboutSearch() {
  const now = site.now();
  const { searchDigests } = site.system.data;
  for await (const old of searchDigests.all({ where: { until: { lte: now } } }))
    await searchDigests.delete(old.id, { forever: true }).catch(ignore("not_found"));
  const snapshot = await openPlatform().searchWarnings();
  const { alerts, organizations } = await activeAlerts(snapshot);
  if (!alerts.size || snapshot.until <= now.getTime()) return;
  await recordActivity(alerts.values(), snapshot.until);
  const operators = new Set(await listAdministrators());
  const recipients = new Map<string, Set<string>>();
  for (const email of operators) recipients.set(email, new Set());
  for (const organization of organizations) {
    for (const email of await listOwners(organization)) {
      const owned = recipients.get(email) ?? new Set();
      owned.add(organization);
      recipients.set(email, owned);
    }
  }
  for (const [to, owned] of recipients) {
    const operator = operators.has(to);
    const relevant = [...alerts.values()].filter(
      (alert) => operator || !alert.organization || owned.has(alert.organization),
    );
    try {
      await sendDigest(to, operator, relevant, snapshot.until);
    } catch (error) {
      if (!refused(error, "duplicate", "condition", "not_found")) throw error;
    }
  }
}
