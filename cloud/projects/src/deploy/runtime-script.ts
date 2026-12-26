import { codesADay, entrypoints } from "@repo/cloud-edge/names";
import type { Place } from "@repo/definition/hosting";
import {
  filesToKeep,
  fingerprint,
  runtimeBindings,
  runtimeScript,
  siteObjectClass,
  uploadAssets,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { type NewScript, pathOf, type Script, uploadScript } from "../account/scripts.ts";
import { findRuntimeOf, type ProjectRuntime } from "../builds/runtimes.ts";
import { folderOf } from "../builds/store.ts";
import { namesOf, type Project, siteAddress, studioAddress } from "../platform.ts";
import { type RuntimeLabel, writeRuntimeLabel } from "./labels.ts";
import { edgeOf } from "./to-edge.ts";

/** The platform pays for Workers AI: about $0.03 for an hour of a recording. */
const hoursHeardADay = 10;
/** How many jobs one project may start. Its site's object does them, beside the visits. */
const jobsAMinute = 300;

/** What a project's Runtime is bound to, and the label of a Runtime that has all of it. */
export const runtimeSettingsOf = Effect.fnUntraced(function* (
  project: Project,
  {
    version,
    hasSearch,
    domain,
    place,
    secretsChange,
  }: {
    readonly version: string;
    readonly hasSearch: boolean;
    readonly domain: string | null;
    readonly place: Place | null;
    /** From `lastChange`. */
    readonly secretsChange: string;
  },
) {
  const toEdge = yield* edgeOf(project);
  const { bucket, searchIndex } = yield* namesOf(project);
  const address = domain === null ? yield* siteAddress(project) : `https://${domain}`;
  const studio = yield* studioAddress(project);
  const bindingsOf = (id: string) =>
    runtimeBindings({
      place,
      bucket,
      searchIndex: hasSearch ? searchIndex : null,
      address,
      studioAddress: studio,
      JOBS_A_MINUTE: { type: "plain_text", text: String(jobsAMinute) },
      EMAIL: toEdge(entrypoints.email),
      BACKUPS: toEdge(entrypoints.backups),
      SITE: toEdge(entrypoints.toSite),
      CANDIDATE: toEdge(entrypoints.toCandidate),
      DEPLOYERS: toEdge(entrypoints.deployers, { folder: folderOf(project) }),
      HOURS_HEARD_A_DAY: { type: "plain_text", text: String(hoursHeardADay) },
      CODES_A_DAY: { type: "plain_text", text: String(codesADay) },
      VERSION: { type: "json", json: { id } },
    });
  const label: RuntimeLabel = {
    project: project.id,
    runtime: version,
    // With the last change of its secrets, because a payment company is only connected when a release
    // goes live, and that must be a Runtime with the new key.
    settings: fingerprint([JSON.stringify([bindingsOf(""), secretsChange])]),
    ...(hasSearch && { search: "yes" }),
  };
  return { bindings: bindingsOf(uploadOf(label)), label };
});

export type RuntimeSettings = Effect.Success<ReturnType<typeof runtimeSettingsOf>>;

/** What an upload of the script calls itself, so that a deployment knows when its object runs it. */
export const uploadOf = ({ runtime, settings }: RuntimeLabel) => `${runtime}-${settings}`;

/** Whether the script is the upload that this label describes. */
export const isUpload = (found: RuntimeLabel | null, { runtime, settings }: RuntimeLabel) =>
  found?.runtime === runtime && found.settings === settings;

/** The versions that a script has beside the one that its label names. */
export const keptBy = ({ keeps = "" }: RuntimeLabel) => keeps.split(",").filter(Boolean);

/**
 * Reads a Runtime once, and gives a function that uploads it as the project's script. `kept` are
 * the versions that stay in the script: the one that visitors get now, or all that it has if nobody
 * could say which one that is. The site's object goes on with the one that its row names, until a
 * deployment has prepared the new one and switches. Studio can be open in a browser, so the scripts
 * of the version `before` stay.
 */
export const readyToUpload = Effect.fnUntraced(function* (
  project: Project,
  runtime: ProjectRuntime,
  { bindings, label }: RuntimeSettings,
  kept: readonly ProjectRuntime[],
  before: RuntimeLabel | null,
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
    : filesToKeep(
        (before && (yield* findRuntimeOf(project, before.runtime)))?.studio ?? [],
        runtime.studio,
      );
  const script = runtimeScript(keptModules.flat(), runtime.version, files.modules);
  const keeps = kept.map(({ version }) => version).join(",");
  const code: Omit<NewScript, "assets"> = {
    main: script.main,
    modules: script.modules.map(({ name, content_type: type, content_base64 }) => ({
      name,
      type,
      bytes: Buffer.from(content_base64, "base64"),
    })),
    compatibility: runtime.compatibility,
    bindings,
    tags: writeRuntimeLabel({ ...label, ...(keeps && { keeps }) }),
    objects: [siteObjectClass],
  };
  return Effect.fnUntraced(function* (target: Script) {
    const { proof } = yield* uploadAssets(
      { name: target.name, path: pathOf(target) },
      files.studio.map(({ bytes, ...file }) => ({ ...file, read: Effect.succeed(bytes) })),
      earlier,
    );
    yield* uploadScript(target, { ...code, assets: { proof, workerFirst: true, rules: {} } });
  });
});
