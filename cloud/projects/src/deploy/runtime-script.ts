import { entrypoints } from "@repo/cloud-edge/names";
import { filesToKeep, fingerprint, runtimeBindings, uploadAssets } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { type NewScript, pathOf, type Script, uploadScript } from "../account/scripts.ts";
import { listStudio, type StoredRuntime } from "../builds/runtimes.ts";
import {
  deriveSecret,
  namesOf,
  Platform,
  type Project,
  siteAddress,
  studioAddress,
} from "../platform.ts";
import { type RuntimeLabel, writeRuntimeLabel } from "./labels.ts";

/** What a project's Runtime is bound to, and the label of a Runtime that has all of it. */
export const runtimeSettings = Effect.fnUntraced(function* (
  project: Project,
  {
    version,
    database,
    searchDatabase,
    domain,
    secrets,
  }: {
    readonly version: string;
    readonly database: string;
    readonly searchDatabase: string | null;
    readonly domain: string | null;
    /** The names of those that somebody set. */
    readonly secrets: readonly string[];
  },
) {
  const { edge } = yield* Platform;
  const { bucket, searchIndex } = yield* namesOf(project);
  const address = domain === null ? yield* siteAddress(project) : `https://${domain}`;
  const studio = yield* studioAddress(project);
  const [secret, key] = [
    yield* deriveSecret("PAKSHI_SECRET", project),
    yield* deriveSecret("PAKSHI_KEY", project),
  ];
  const toEdge = (entrypoint: string) =>
    ({ type: "service", service: edge, entrypoint, props: { project: project.name } }) as const;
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
      VERSION: { type: "json", json: { id } },
      PAKSHI_SECRET: { type: "secret_text", text: secret },
      PAKSHI_KEY: { type: "secret_text", text: key },
    });
  const label: RuntimeLabel = {
    project: project.id,
    runtime: version,
    // With the names of its secrets, because a payment company is only connected when a release goes
    // live, and that must be a Runtime with the new key. Their values aren't in it.
    settings: fingerprint([JSON.stringify([bindingsOf(""), secrets.toSorted()])]),
  };
  return { bindings: bindingsOf(runtimeVersionOf(label)), label };
});

export type RuntimeSettings = Effect.Success<ReturnType<typeof runtimeSettings>>;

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
