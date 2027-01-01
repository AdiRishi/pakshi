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
  meter?: EmailMeter | WorkflowMeter | "audio" | "storage" | "previews";
};
const names = {
  audio: "Transcription",
  starts: "Live workflow starts",
  open: "Open live workflows",
  previewStarts: "Preview workflow starts",
  previewOpen: "Open preview workflows",
  storage: "Managed file storage",
  previews: "Preview storage",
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

export async function warnAboutStorage() {
  const now = site.now();
  const { previews, ...snapshot } = await openPlatform().storageWarnings();
  await notify({ ...snapshot, meter: "storage" }, now);
  await notify(
    {
      until: snapshot.until,
      installation: null,
      meter: "previews",
      sites: previews.map((reading) => ({ ...reading, organization: null })),
    },
    now,
  );
}

function digestFor(meter: Snapshot["meter"], paused: boolean) {
  if (!meter) return { topic: "search", resource: "search.remote", retry: 0 } as const;
  if (meter === "storage" || meter === "previews")
    return { topic: "storage", resource: "files." + meter, retry: 0 } as const;
  if (meter === "audio")
    return { topic: "audio", resource: "audio.submitted", retry: day } as const;
  if (isWorkflowMeter(meter))
    return {
      topic: "workflows",
      resource: "workflow." + meter,
      retry: countsOpen(meter) || paused ? 0 : 3 * hour,
    } as const;
  return { topic: "mail", resource: "email." + meter, retry: day } as const;
}

async function notify(snapshot: Snapshot, now: Date) {
  const { meter, until } = snapshot;
  const { alerts, organizations } = await activeAlerts(snapshot);
  const paused = [...alerts.values()].every(({ level }) => level === "paused");
  const { topic, resource, retry } = digestFor(meter, paused);
  const expires = until + retry;
  if (!alerts.size || expires <= now.getTime()) return;
  const ended = until <= now.getTime();

  if (meter) for (const alert of alerts.values()) alert.resource = names[meter];
  await notifyLimits({
    topic,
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
      if (meter && isWorkflowMeter(meter)) {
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
      if (topic === "storage") {
        const remedy = operator
          ? "Review managed file storage under Installation."
          : "Cancel unfinished uploads or ask the installation administrator for more space.";
        return `New uploads must fit in the remaining space. Reserved uploads can finish. Reads, exports and cleanup still work. Space returns when files leave storage. There is no scheduled reset.\n\n${remedy}`;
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
