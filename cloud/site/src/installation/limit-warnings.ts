import { hashOf } from "@repo/cloud-contract";
import { refused } from "pakshi";

import { ignore } from "../data/refusals";
import { listAdministrators, listOwners } from "../people/members";
import { ownedOrganizations } from "../people/people";
import { consoleTitle, site } from "../site";

type Level = "near" | "spent" | "paused";
export type Alert = {
  resource?: string;
  window?: { until: number; id: string; ownership: number; ended: boolean };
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

interface Digest {
  topic: "search" | "projects" | "mail" | "audio" | "workflows";
  period: string;
  ended?: boolean;
  until: number;
  alerts: Map<string, Alert>;
  organizations: Set<string>;
  current: (owned: Set<string>, batch: readonly Alert[]) => Promise<boolean>;
  subject: string;
  help: (operator: boolean) => string;
}

const keyOf = ({ key, level }: Alert) => key + ":" + level;

// A burst can pass both thresholds between checks. One digest covers both.
const thresholds = (alert: Alert): Alert[] =>
  alert.level === "spent" ? [{ ...alert, level: "near" }, alert] : [alert];

async function recordActivity({ alerts, period, topic }: Digest) {
  const { deeds } = site.system.data;
  for (const alert of Array.from(alerts.values()).flatMap(thresholds)) {
    if (alert.window?.ended) continue;
    const id = hashOf(period + ":" + keyOf(alert));
    if (await deeds.get({ id })) continue;
    const { level, projectName, organization, organizationName } = alert;
    // This belongs to installation history. A transfer must not reveal an earlier owner's warnings.
    await deeds
      .create(
        {
          by: consoleTitle,
          what: `limits.${topic}_${level}`,
          about: alert.resource ?? null,
          ...(alert.window && {
            warningUntil: new Date(alert.window.until),
            warningSite: { id: alert.window.id, ownership: alert.window.ownership },
          }),
          projectName: projectName ?? null,
          organization: organization ?? null,
          organizationName: organizationName ?? null,
        },
        { id },
      )
      .catch(ignore("duplicate"));
  }
}

async function canReceive(
  to: string,
  operator: boolean,
  batch: readonly Alert[],
  snapshot: Digest,
) {
  if (operator) return (await listAdministrators()).includes(to);
  const account = await site.system.accounts.get({ email: to });
  if (!account) return false;
  const owned = new Set((await ownedOrganizations(account.id)).map(({ id }) => id));
  return snapshot.current(owned, batch);
}

async function sendDigest(
  to: string,
  operator: boolean,
  alerts: readonly Alert[],
  snapshot: Digest,
) {
  const { until } = snapshot;
  const { searchDigests } = site.system.data;
  const id = hashOf(`${snapshot.period}:${to}`);
  const previous = await searchDigests.get({ id });
  const queued = new Set(previous?.queued?.map(({ key }) => key));
  if (snapshot.topic === "projects") {
    // Keep the standing thresholds but drop expired hourly windows before writing another digest.
    const current = new Set(alerts.flatMap((alert) => thresholds(alert).map(keyOf)));
    for (const key of queued)
      if ((key.startsWith("previewHour:") || key.startsWith("deployHour:")) && !current.has(key))
        queued.delete(key);
  }
  const pending = new Set(previous?.pending?.map(({ key }) => key));
  // Only the original recipient can retry a warning after the window closes.
  const due = alerts.filter(
    (alert) => !queued.has(keyOf(alert)) && (!alert.window?.ended || pending.has(keyOf(alert))),
  );
  if (!due.length) return;

  // A lost acknowledgement must retry the same queue key, even if more sites are now near the limit.
  const retry = due.filter((alert) => pending.has(keyOf(alert)));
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
  const once = snapshot.topic + ":" + hashOf(JSON.stringify([id, digest.pending]));
  // An earlier digest may already be in the queue. Remember superseded warnings even
  // when another scope in that digest needs a retry before we can send exhaustion.
  for (const alert of due) {
    if (alert.level !== "spent") continue;
    const near = keyOf({ ...alert, level: "near" });
    if (pending.has(near) || pending.has(keyOf(alert))) queued.add(near);
  }
  const description = (level: Level, ended = false) => {
    if (ended) return level === "near" ? "reached 80%" : "reached the limit";
    if (level === "spent" && (snapshot.topic === "mail" || snapshot.topic === "audio"))
      return "daily limit reached";
    if (level === "spent" && (snapshot.topic === "projects" || snapshot.topic === "workflows"))
      return "limit reached";
    return status[level];
  };
  const lines = batch.map((alert) => {
    const levels = thresholds(alert).filter((level) => !queued.has(keyOf(level)));
    for (const level of levels) queued.add(keyOf(level));
    return (
      alert.label +
      " · " +
      levels
        .map(({ level }) => description(level, alert.window?.ended ?? snapshot.ended))
        .join(", ")
    );
  });

  try {
    await site.rateLimit(`${snapshot.topic}-warnings`, {
      times: 12,
      per: "hour",
      for: operator ? "operators" : "owners",
    });
    if (!(await canReceive(to, operator, batch, snapshot))) return;
    await site.system.email.send({
      to,
      once,
      subject: `${snapshot.subject} on ${consoleTitle}`,
      text: `${lines.join("\n")}\n\n${snapshot.help(operator)}\n\n${site.url(operator ? "/installation/usage" : "/sites")}`,
    });
  } catch {
    return;
  }
  await searchDigests.update(digest, {
    queued: Array.from(queued, (key) => ({ key })),
    pending: null,
  });
}

export async function notifyLimits(snapshot: Digest) {
  const { alerts, organizations } = snapshot;
  await recordActivity(snapshot);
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
      await sendDigest(to, operator, relevant, snapshot);
    } catch (error) {
      if (!refused(error, "duplicate", "condition", "not_found")) throw error;
    }
  }
}
