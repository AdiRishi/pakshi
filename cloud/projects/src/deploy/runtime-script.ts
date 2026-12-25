import { entrypoints } from "@repo/cloud-edge/names";
import { filesToKeep, fingerprint, runtimeBindings, uploadAssets } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { type NewScript, pathOf, type Script, uploadScript } from "../account/scripts.ts";
import { listStudio, type StoredRuntime } from "../builds/runtimes.ts";
import { deriveSecret, namesOf, type Project, siteAddress, studioAddress } from "../platform.ts";
import { type RuntimeLabel, writeRuntimeLabel } from "./labels.ts";
import { edgeOf } from "./to-edge.ts";

/** The platform pays for Workers AI: about $0.03 for an hour of a recording. */
const hoursHeardADay = 10;

/** What a project's Runtime is bound to, and the label of a Runtime that has all of it. */
export const runtimeSettingsOf = Effect.fnUntraced(function* (
  project: Project,
  {
    version,
    database,
    searchDatabase,
    domain,
    secretsChange,
  }: {
    readonly version: string;
    readonly database: string;
    readonly searchDatabase: string | null;
    readonly domain: string | null;
    /** From `lastChange`. */
    readonly secretsChange: string;
  },
) {
  const toEdge = yield* edgeOf(project);
  const { bucket, searchIndex } = yield* namesOf(project);
  const address = domain === null ? yield* siteAddress(project) : `https://${domain}`;
  const studio = yield* studioAddress(project);
  const [secret, key] = [
    yield* deriveSecret("PAKSHI_SECRET", project),
    yield* deriveSecret("PAKSHI_KEY", project),
  ];
  const bindingsOf = (id: string) =>
    runtimeBindings({
      database,
      bucket,
      search: searchDatabase === null ? null : { database: searchDatabase, index: searchIndex },
      address,
      studioAddress: studio,
      version,
      JOBS: toEdge(entrypoints.jobQueue),
      EMAIL: toEdge(entrypoints.email),
      SITE: toEdge(entrypoints.toSite),
      CANDIDATE: toEdge(entrypoints.toCandidate),
      HOURS_HEARD_A_DAY: { type: "plain_text", text: String(hoursHeardADay) },
      VERSION: { type: "json", json: { id } },
      PAKSHI_SECRET: { type: "secret_text", text: secret },
      PAKSHI_KEY: { type: "secret_text", text: key },
    });
  const label: RuntimeLabel = {
    project: project.id,
    runtime: version,
    // With the last change of its secrets, because a payment company is only connected when a release
    // goes live, and that must be a Runtime with the new key.
    settings: fingerprint([JSON.stringify([bindingsOf(""), secretsChange])]),
  };
  return { bindings: bindingsOf(runtimeVersionOf(label)), label };
});

export type RuntimeSettings = Effect.Success<ReturnType<typeof runtimeSettingsOf>>;

/** What the Runtime calls itself. A deployment's requests name the one that must answer. */
export const runtimeVersionOf = ({ runtime, settings }: RuntimeLabel) => `${runtime}-${settings}`;

/**
 * Reads a Runtime once, and gives a function that uploads it as one of the project's scripts.
 * Studio can be open in a browser, so the scripts of the version `before` stay.
 */
export const readyToUpload = Effect.fnUntraced(function* (
  { compatibility, main, studio, readFiles }: StoredRuntime,
  { bindings, label }: RuntimeSettings,
  before: RuntimeLabel | null,
) {
  const files = yield* readFiles;
  const earlier = before ? filesToKeep(yield* listStudio(before.runtime), studio) : [];
  const code: Omit<NewScript, "assets"> = {
    main,
    modules: files.modules,
    compatibility,
    bindings,
    tags: writeRuntimeLabel(label),
  };
  return Effect.fnUntraced(function* (script: Script) {
    const { proof } = yield* uploadAssets(
      { name: script.name, path: pathOf(script) },
      files.studio.map(({ bytes, ...file }) => ({ ...file, read: Effect.succeed(bytes) })),
      earlier,
    );
    yield* uploadScript(script, { ...code, assets: { proof, workerFirst: true, rules: {} } });
  });
});
