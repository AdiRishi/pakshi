import {
  deployRelease,
  type Change,
  type OperatorSettings,
  type RuntimeBundle,
  type Target,
} from "@repo/deploy";
import { openArchive } from "@repo/recovery-kit";
import type { ReleaseBuild } from "@repo/release-format";
import * as Redacted from "effect/Redacted";

import { cloudflareHost, type OpenHost } from "./host.ts";
import { saveStaffHeader } from "./staff.ts";

async function release(
  { accountId, name, ...bundle }: Target & RuntimeBundle,
  change: Change,
  openHost: OpenHost,
) {
  const target = { accountId, name };
  const { staffToken, ...released } = await deployRelease(
    { ...target, ...bundle },
    change,
    openHost,
  );
  const { headerFile } = await saveStaffHeader(target, `Bearer ${Redacted.value(staffToken)}`);
  return { ...released, headerFile };
}

export function deploy(
  {
    build,
    simulated,
    settings,
    ...target
  }: Target & RuntimeBundle & Extract<Change, { build: ReleaseBuild }>,
  openHost: OpenHost = cloudflareHost,
) {
  return release(target, { build, simulated, settings }, openHost);
}

export function rollback(
  {
    buildId,
    settings,
    ...target
  }: Target & RuntimeBundle & { buildId?: string | undefined; settings: OperatorSettings },
  openHost: OpenHost = cloudflareHost,
) {
  return release(target, { rollback: buildId, settings }, openHost);
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

function age(since: string) {
  const minutes = Math.round((Date.now() - Date.parse(since)) / 60_000);
  if (minutes < 120) return plural(minutes, "minute");
  const hours = Math.round(minutes / 60);
  return hours < 48 ? plural(hours, "hour") : plural(Math.round(hours / 24), "day");
}

/** Deploys the build of a backup with its rows and files, to a site that has no data. */
export async function restoreSite(
  {
    archive,
    simulated,
    settings,
    ...target
  }: Target & RuntimeBundle & { archive: string; simulated: boolean; settings: OperatorSettings },
  openHost: OpenHost = cloudflareHost,
) {
  const host = await openHost(target);
  using saved = await openArchive(archive, host.environment);
  const { build, report, digest, deployment, jobs, runs, schedules, tooLarge } = saved;
  const { createdAt, counts, objects, missing, identity } = report;
  // A test site stays one, also as a copy, and also if a second try leaves out the option.
  let test = simulated || report.mode === "simulated";
  const own = Object.keys(build.settings ?? {}).map((name) => "PAKSHI_SITE_" + name);
  const describe = (configured: boolean, before: boolean) => [
    `This is a backup of ${identity.project}. It is ${age(createdAt)} old, from ${createdAt}. Nothing saved since then comes back.`,
    test
      ? `${target.name} will be a test site. It only simulates email, webhooks and checkout.`
      : `${target.name} will send real email.${before ? "" : ` If ${identity.project} still runs, stop now and add --simulate-email. Otherwise both write to your customers.`}`,
    "The backup has no staff accounts. Invite the owner again with --owner, and then everybody else in Studio.",
    `Visitors have to sign in again with a code. Their passwords are not in the backup.${before ? "" : " Staff have to turn off two-step sign-in for those who use it, because its key is not in the backup either."}`,
    configured
      ? "The site still has its settings."
      : `The site needs its settings again.${own.length ? ` Its own are ${own.join(", ")}.` : ""} The deployment stops and names one that a module misses.`,
    jobs
      ? `${plural(jobs, "job")} had not finished and will run again. Somebody can get an email twice.`
      : "No job was waiting.",
    ...(schedules.length
      ? [
          `These schedules have missed their time since the backup, and each runs once: ${schedules.join(", ")}.`,
        ]
      : []),
    ...(runs
      ? [
          `${plural(runs, "workflow run")} had not finished and can't go on. Start what is still needed again.`,
        ]
      : []),
    ...(tooLarge.length
      ? [
          `Cloudflare's API takes no file above 300 MB. Copy these into the bucket ${target.name}-files yourself, as the guide explains:`,
          ...tooLarge.map(({ key, path }) => `  ${path} in the backup, as ${key}`),
        ]
      : []),
    ...(missing.length ? [`The backup already lacked these files: ${missing.join(", ")}.`] : []),
  ];
  const released = await release(
    target,
    {
      build,
      simulated: test,
      settings,
      saved: {
        digest,
        deployment,
        isEmpty: (storage) => saved.isEmpty(host.store(storage)),
        announce(known, before) {
          test ||= known?.mode === "simulated";
          const configured = before || Object.keys(known?.values ?? {}).length > 0;
          for (const line of describe(configured, before)) console.error(line);
        },
        load: (storage) => saved.load(host.store(storage), console.error),
      },
    },
    openHost,
  );
  return {
    ...released,
    restored: {
      project: identity.project,
      mode: test ? "simulated" : "production",
      createdAt,
      counts,
      files: objects,
      jobs,
      schedules,
      runs,
    },
  };
}
