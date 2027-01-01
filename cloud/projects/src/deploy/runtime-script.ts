import { randomUUID } from "node:crypto";

import { codesADay } from "@repo/cloud-contract/limits";
import { entrypoints, isPreviewName } from "@repo/cloud-edge/names";
import {
  filesToKeep,
  fingerprint,
  runtimeBindings,
  runtimeScript,
  siteObjectClass,
  uploadAssets,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import type { NewScript, Script } from "../account/scripts.ts";
import type { ProjectRuntime } from "../builds/runtimes.ts";
import { folderOf } from "../builds/store.ts";
import { namesOf, Platform, type Project, siteAddress, studioAddress } from "../platform.ts";
import { type RuntimeLabel, writeRuntimeLabel } from "./labels.ts";
import { edgeOf } from "./to-edge.ts";

/** Kept for older Runtime versions during rollout and rollback. */
const hoursHeardADay = 10;
/** How many jobs one project may start. Its site's object does them, beside the visits. */
const jobsAMinute = 300;

/** What a project's Runtime is bound to, and the label of a Runtime that has all of it. */
export const runtimeSettingsOf = Effect.fnUntraced(function* (
  project: Project,
  input: Pick<RuntimeLabel, "runtime" | "search" | "config"> | RuntimeLabel,
) {
  const { runtime, search, config } = input;
  const { domain, place, secretsChange } = config;
  const preview = isPreviewName(project.name);
  const scope: { projectId: string; previewId?: string } = config.previewOf
    ? { projectId: config.previewOf, previewId: project.id }
    : { projectId: project.id };
  const toEdge = yield* edgeOf(project);
  const { prefix, visitsWorker } = yield* Platform;
  const { bucket, searchIndex } = yield* namesOf(project);
  const address = domain === null ? yield* siteAddress(project) : `https://${domain}`;
  const studio = yield* studioAddress(project);
  type Search = "none" | "identity" | "hosted";
  type Layout = { search: Search; reporting: boolean; audio?: boolean; storage?: boolean };
  const bindingsOf = (id: string, layout: Layout) =>
    runtimeBindings({
      place,
      bucket,
      searchIndex: search ? searchIndex : null,
      address,
      studioAddress: studio,
      visits: visitsWorker ? { service: visitsWorker, site: `hosted-${bucket}` } : null,
      ...(layout.storage && {
        HOSTED_STORAGE: {
          type: "service",
          service: prefix + "-engine",
          entrypoint: "HostedStorage",
          props: scope,
        },
      }),
      ...(layout.reporting && {
        HOSTED_REPORTING: {
          type: "service",
          service: `${prefix}-engine`,
          entrypoint: "HostedReporting",
          props: scope,
        },
      }),
      ...(config.turnstile && {
        PAKSHI_TURNSTILE: {
          type: "service",
          service: prefix + "-engine",
          entrypoint: "HostedTurnstile",
          props: {
            projectId: config.turnstile,
            name: project.name,
            ...(preview && { previewId: project.id }),
          },
        },
      }),
      JOBS_A_MINUTE: { type: "plain_text", text: String(jobsAMinute) },
      ...(preview && { SIMULATED: { type: "plain_text", text: "preview" } }),
      EMAIL: preview ? null : toEdge(entrypoints.email),
      BACKUPS: preview ? null : toEdge(entrypoints.backups),
      SITE: toEdge(entrypoints.toSite),
      CANDIDATE: preview ? null : toEdge(entrypoints.toCandidate),
      DEPLOYERS: toEdge(entrypoints.deployers, { folder: folderOf(project) }),
      HOURS_HEARD_A_DAY: preview ? null : { type: "plain_text", text: String(hoursHeardADay) },
      ...(layout.audio && {
        HOSTED_AUDIO: {
          type: "service",
          service: prefix + "-engine",
          entrypoint: "HostedAudio",
          props: { projectId: project.id },
        },
      }),
      CODES_A_DAY: { type: "plain_text", text: String(codesADay) },
      ...(layout.search === "hosted" && {
        HOSTED_SEARCH: {
          type: "service",
          service: `${prefix}-engine`,
          entrypoint: "HostedSearch",
          props: { projectId: project.id, index: searchIndex },
        },
      }),
      VERSION: {
        type: "json",
        json: {
          id,
          ...(layout.search !== "none" && {
            search: { installation: prefix, projectId: project.id, previewId: null },
          }),
        },
      },
    });
  const settingsOf = (layout: Layout) =>
    fingerprint([JSON.stringify([bindingsOf("", layout), secretsChange])]);
  // Failed replacements must restore the exact binding layout of the previous upload.
  const current: Layout = {
    search: search && !preview ? "hosted" : "none",
    reporting: !preview || !!config.previewOf,
    audio: !preview,
    storage: !preview || !!config.previewOf,
  };
  const previous = { ...current, storage: false };
  const older: Layout[] = [
    previous,
    { ...previous, reporting: false },
    { ...previous, audio: false },
    { search: "none", reporting: false },
  ];
  if (search && !preview)
    older.push({ search: "identity", reporting: false }, { search: "hosted", reporting: false });
  const layout =
    ("settings" in input && older.find((one) => input.settings === settingsOf(one))) || current;
  const label: RuntimeLabel = {
    attempt: randomUUID(),
    project: project.id,
    runtime,
    config,
    // With the last change of its secrets, because a payment company is only connected when a release
    // goes live, and that must be a Runtime with the new key.
    settings: settingsOf(layout),
    ...(search && { search }),
  };
  return { bindings: bindingsOf(uploadOf(label), layout), label };
});

export type RuntimeSettings = Effect.Success<ReturnType<typeof runtimeSettingsOf>>;

/** What an upload of the script calls itself, so that a deployment knows when its object runs it. */
export const uploadOf = ({ runtime, settings }: RuntimeLabel) => `${runtime}-${settings}`;

/** Whether the script is the upload that this label describes. */
export const isUpload = (found: RuntimeLabel | null, { runtime, settings }: RuntimeLabel) =>
  found?.runtime === runtime && found.settings === settings;

/** The versions that a script has beside the one that its label names. */
export const keptBy = ({ keeps = "" }: RuntimeLabel) => keeps.split("|").filter(Boolean);

/**
 * Prepares a Runtime for upload as the project's script. `kept` are
 * the versions that stay in the script: the one that visitors get now, or all that it has if nobody
 * could say which one that is. The site's object goes on with the one that its row names, until a
 * deployment has prepared the new one and switches. Studio can be open in a browser, so the scripts
 * of the version `before` stay.
 */
export const readyToUpload = Effect.fnUntraced(function* (
  target: Script,
  runtime: ProjectRuntime,
  { bindings, label }: RuntimeSettings,
  kept: readonly ProjectRuntime[],
  before: ProjectRuntime | null,
) {
  const files = yield* runtime.readFiles;
  const keptModules = yield* Effect.forEach(kept, ({ readFiles }) =>
    Effect.map(readFiles, ({ modules }) => modules),
  );
  const replaced = new Set(runtime.studio.map(({ path }) => path));
  const earlier = kept.length
    ? [
        ...new Map(kept.flatMap(({ studio }) => studio).map((file) => [file.path, file])).values(),
      ].filter(({ path }) => !replaced.has(path))
    : filesToKeep("studio", before?.studio ?? [], runtime.studio);
  const script = runtimeScript(keptModules.flat(), runtime.version, files.modules);
  const allIncapable = [runtime, ...kept].every((one) => one.enforcesStaffScope === false);
  const keeps = kept.map(({ version }) => version).join("|");
  const { proof } = yield* uploadAssets(
    target,
    files.studio.map(({ bytes, ...file }) => ({ ...file, read: Effect.succeed(bytes) })),
    earlier,
  );
  return {
    assets: { proof, workerFirst: true, rules: {} },
    main: script.main,
    modules: script.modules.map(({ name, content_type: type, content_base64 }) => ({
      name,
      type,
      bytes: Buffer.from(content_base64, "base64"),
    })),
    compatibility: runtime.compatibility,
    bindings,
    tags: writeRuntimeLabel({
      ...label,
      ...(keeps && { keeps }),
      ...(allIncapable && { enforcesStaffScope: "no" }),
    }),
    objects: [siteObjectClass],
  } satisfies NewScript;
});
