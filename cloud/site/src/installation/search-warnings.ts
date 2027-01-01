import {
  countsOpen,
  isWorkflowMeter,
  type WorkflowMeter,
  type EmailMeter,
} from "@repo/cloud-contract/limits";
import type { Engine } from "@repo/cloud-projects";
import { day, hour } from "@repo/definition/time";

import { ignore } from "../data/refusals";
import { openPlatform } from "../platform";
import { findUsageOwners } from "../projects/ownership";
import { say } from "../say";
import { site } from "../site";
import { type Alert, notifyLimits } from "./limit-warnings";

type Snapshot = Awaited<ReturnType<Engine["searchWarnings"]>> & {
  meter?: EmailMeter | WorkflowMeter | "audio";
};
const names = {
  audio: "Transcription",
  starts: "Live workflow starts",
  open: "Open live workflows",
  previewStarts: "Preview workflow starts",
  previewOpen: "Open preview workflows",
  code: "Sign-in codes",
  notice: "Notices",
  letter: "Letters",
  recipients: "Notices and letters combined",
};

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
  await notify(await openPlatform().searchWarnings(), now);
}

export async function warnAboutWorkflows() {
  const now = site.now();
  for (const snapshot of await openPlatform().workflowWarnings()) await notify(snapshot, now);
}

export async function warnAboutMail() {
  const now = site.now();
  for (const snapshot of await openPlatform().mailWarnings()) await notify(snapshot, now);
}

export async function warnAboutAudio() {
  const now = site.now();
  for (const snapshot of await openPlatform().audioWarnings())
    await notify({ ...snapshot, meter: "audio" }, now);
}

async function notify(snapshot: Snapshot, now: Date) {
  const { meter, until } = snapshot;
  const { alerts, organizations } = await activeAlerts(snapshot);
  const workflows = meter && isWorkflowMeter(meter);
  const paused = [...alerts.values()].every(({ level }) => level === "paused");
  const retry = workflows ? (countsOpen(meter) || paused ? 0 : 3 * hour) : meter ? day : 0;
  const expires = until + retry;
  if (!alerts.size || expires <= now.getTime()) return;
  const ended = until <= now.getTime();

  if (meter) for (const alert of alerts.values()) alert.resource = names[meter];
  const resource = workflows
    ? "workflow." + meter
    : meter === "audio"
      ? "audio.submitted"
      : meter
        ? "email." + meter
        : "search.remote";
  await notifyLimits({
    topic: workflows ? "workflows" : meter === "audio" ? "audio" : meter ? "mail" : "search",
    period: resource + ":" + until,
    until: expires,
    ended,
    alerts,
    organizations,
    async current(owned, batch) {
      const sites = snapshot.sites.filter(({ owner }) => owned.has(owner.organizationId));
      const current = await activeAlerts({ ...snapshot, sites });
      return current.organizations.size > 0 && batch.every(({ key }) => current.alerts.has(key));
    },
    subject: meter ? names[meter] : "Remote search",
    help(operator) {
      if (meter === "audio") {
        const next = operator
          ? "Review transcription limits under Installation."
          : "Ask the installation administrator to review transcription limits.";
        const reset = say(new Date(until));
        return ended
          ? `This count reset on ${reset}. Check Usage for current limits.\n\n${next}`
          : `New pieces wait until enough seconds are available. Completed transcripts stay readable. Daily counts reset on ${reset}. A pause stays in place until the limit changes.\n\n${next}`;
      }
      if (workflows) {
        const period = paused
          ? "The administrator paused this pool."
          : countsOpen(meter)
            ? "Places free up as runs finish."
            : "Minute ending " + say(new Date(until)) + ".";
        const next = operator
          ? "Review workflow limits under Installation."
          : "Ask the installation administrator to review workflow limits.";
        if (ended)
          return `This count reset on ${say(new Date(until))}. Check Usage for current limits.\n\n${next}`;
        return `${period} New starts and restarts wait for capacity. Active runs continue. A pause stays in place until the limit changes.\n\n${next}`;
      }
      if (meter) {
        const next = operator
          ? "Review email limits under Installation."
          : "Ask the installation administrator to review email limits.";
        if (ended)
          return `This count reset on ${say(new Date(until))}. Check Usage for current limits.\n\n${next}`;
        return `Notices and letters wait for capacity. Request a new sign-in code if yours could not be sent. This count resets on ${say(new Date(until))}. Other limits can still apply. A pause stays in place until the limit changes.\n\n${next}`;
      }
      return `At the limit, hybrid search can still return local word matches. Semantic search needs a remote request for new results. Monthly counts reset on ${say(new Date(until))}. A pause stays in place until the limit changes.

${operator ? "Review remote search limits under Installation." : "Ask the installation administrator to review the limits if you need more requests."}`;
    },
  });
}
