import { Refused } from "@repo/cloud-contract";
import { minute, hour } from "@repo/definition/time";
import { refused, type BatchOf, type RecordOf } from "pakshi";

import { type Asked, saveForCaller } from "../people/people";
import { hasChanged } from "../people/save";
import { limitTo } from "../platform";
import { site } from "../site";
import { privateLimits } from "./limits";

type Batch = BatchOf<typeof site.system>;
type Guard = (data: Batch) => void;
type Policy = RecordOf<typeof site.system.data.projectLimits>;
type Project = RecordOf<typeof site.system.data.projects>;
export type Settings = Policy["settings"];
export const installation = "installation";
export const readPolicy = () => site.system.data.projectLimits.get({ target: installation });

export function active(settings: Settings, now: number) {
  return settings?.expires != null && settings.expires <= now ? null : settings;
}

export function capacity(used: number, limit: number | null, until: number | null = null) {
  const remaining = limit === null ? null : Math.max(0, limit - used);
  const warning =
    limit === null
      ? null
      : limit === 0
        ? "paused"
        : used >= limit
          ? "spent"
          : used >= limit - Math.floor(limit / 5)
            ? "near"
            : null;
  return { used, limit, remaining, until, warning } as const;
}

export function projectCapacity(
  project: Project,
  previews: number,
  defaults: Settings,
  override: Settings,
  now: number,
) {
  const own = active(override, now);
  const limit = (key: "sitePreviews" | "previewHour" | "deployHour" | "deployMinute") =>
    own?.[key] ?? defaults?.[key] ?? privateLimits[key];
  function window(key: "previewHour" | "deployHour" | "deployMinute") {
    const value = project[key];
    return value && value.until > now
      ? {
          ...capacity(value.used, limit(key), value.until),
          carried: value.ownership !== project.ownership,
        }
      : { ...capacity(0, limit(key)), carried: false };
  }
  return {
    sitePreviews: capacity(previews, limit("sitePreviews")),
    previewHour: window("previewHour"),
    deployMinute: window("deployMinute"),
    deployHour: window("deployHour"),
    exception: own,
  };
}

// Every change to the counted inventory advances this row in the same batch. An
// admission or review can then check all the counts it read with one condition.
export function inventoryChanged(data: Batch) {
  data.projectLimits.upsert({ target: installation }, { changed: site.now() });
}

export function guardPolicy(
  data: Batch,
  policy: Policy | null,
  values?: { revision: number; settings: Settings },
) {
  const change = { changed: site.now(), ...values };
  if (policy) data.projectLimits.update(policy.id, change, { if: { version: policy.version } });
  else data.projectLimits.create({ target: installation, ...change });
}

async function admit<A>(
  decide: (policy: Policy | null) => Promise<Guard | void>,
  commit: (guard: Guard) => Promise<A>,
) {
  for (let tries = 0; ; tries++) {
    const policy = await readPolicy();
    const write = await decide(policy);
    try {
      return await commit((data) => {
        guardPolicy(data, policy);
        write?.(data);
      });
    } catch (error) {
      if (
        (!(error instanceof Refused) && !refused(error, "condition", "duplicate")) ||
        (await readPolicy())?.version === policy?.version
      )
        throw error;
      if (tries >= 7) throw hasChanged();
    }
  }
}

export function organizationSlots(organizationId: string) {
  return site.system.data.projects.count({
    where: { or: [{ organizationId }, { transferToId: organizationId }] },
  });
}

async function checkSites(policy: Policy | null, organizationId: string, moving: boolean) {
  const { projects } = site.system.data;
  const { sites, organization } = policy?.settings ?? privateLimits;
  if (organization !== null && (await organizationSlots(organizationId)) >= organization)
    throw new Refused({
      reason:
        "This organization has reached its site limit. Ask the installation administrator for more space.",
    });
  if (!moving && sites !== null && (await projects.count()) >= sites)
    throw new Refused({
      reason:
        "The installation has reached its site limit. Ask the installation administrator for more space.",
    });
}

export async function checkDestination(id: string) {
  await checkSites(await readPolicy(), id, true);
}

export function admitSite<A>(id: string, moving: boolean, commit: (guard: Guard) => Promise<A>) {
  return admit((policy) => checkSites(policy, id, moving), commit);
}

function checkBudget(
  what: string,
  hourly: ReturnType<typeof capacity>,
  perMinute?: ReturnType<typeof capacity>,
) {
  const full = [hourly, ...(perMinute ? [perMinute] : [])].filter((one) => one.remaining === 0);
  if (!full.length) return;
  if (full.some((one) => one.limit === 0))
    throw new Refused({
      reason: `${what} are paused. Ask the installation administrator to review the limit.`,
    });
  const until = Math.max(...full.map((one) => one.until ?? 0));
  throw new Refused({
    reason: `${what} have reached the ${full.includes(hourly) ? "hour" : "minute"} limit. Try again at ${new Date(until).toISOString()}.`,
  });
}

async function checkStart(project: Project, policy: Policy | null, preview: boolean) {
  const { previews, projectLimits } = site.system.data;
  const { id } = project;
  const all = policy?.settings?.previews;
  const [own, count, total] = await Promise.all([
    projectLimits.get({ target: id }),
    preview ? previews.count({ where: { projectId: id } }) : 0,
    preview && all != null ? previews.count() : 0,
  ]);
  const now = site.now().getTime();
  const limits = projectCapacity(
    project,
    count,
    policy?.settings ?? null,
    own?.settings ?? null,
    now,
  );
  if (preview) {
    if (all != null && total >= all)
      throw new Refused({
        reason:
          "The installation has reached its preview limit. Wait for cleanup or ask the installation administrator for more space.",
      });
    if (limits.sitePreviews.remaining === 0)
      throw new Refused({
        reason:
          "This site has reached its preview limit. End a preview or ask the installation administrator for more space.",
      });
    checkBudget("Preview starts", limits.previewHour);
  } else checkBudget("Deploy attempts", limits.deployHour, limits.deployMinute);
  return { limits, now };
}

/** Keep the existing request throttle ahead of Engine's build and lease checks. */
export async function checkPreview(project: Project) {
  await checkStart(project, await readPolicy(), true);
  await limitTo(privateLimits.previewHour, "preview", project.id);
}

export async function admitStart(asked: Asked, start: "deploy" | Guard) {
  const { id } = asked;
  const preview = start !== "deploy";
  let checked = false;
  await admit(
    async (policy) => {
      const project = await site.system.data.projects.get({ id });
      if (!project || project.ownership !== asked.ownership) throw hasChanged();
      const { limits, now } = await checkStart(project, policy, preview);

      // The old first-use windows can still be open for sites present at upgrade.
      const installed = policy?.createdAt.getTime() ?? now;
      if (
        !preview &&
        !checked &&
        project.createdAt.getTime() < installed &&
        now < installed + hour
      ) {
        if (now < installed + minute)
          await limitTo(privateLimits.deployMinute, "deploy", id, "minute");
        await limitTo(privateLimits.deployHour, "deploy", id);
        checked = true;
      }
      const next = (key: "previewHour" | "deployHour" | "deployMinute") => {
        const { used, until } = limits[key];
        return {
          used: used + 1,
          until: until ?? now + (key === "deployMinute" ? minute : hour),
          ownership:
            until === null ? asked.ownership : (project[key]?.ownership ?? asked.ownership),
        };
      };
      const windows = preview
        ? { previewHour: next("previewHour") }
        : { deployMinute: next("deployMinute"), deployHour: next("deployHour") };
      return (data) => {
        data.projects.update(id, windows, { if: { takenOffline: false, dataGoesAt: null } });
        if (preview) start(data);
      };
    },
    (guard) => saveForCaller(asked, guard),
  );
}
