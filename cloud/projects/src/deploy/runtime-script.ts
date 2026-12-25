import { entrypoints } from "@repo/cloud-edge/contract";
import { fingerprint, type NewBinding } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import type { NewScript } from "../account/scripts.ts";
import type { StoredRuntime } from "../builds/runtimes.ts";
import { dataName, deriveSecret, Platform, type Project, siteAddress } from "../platform.ts";
import { type RuntimeLabel, writeRuntimeLabel } from "./labels.ts";

type PlainBinding = Exclude<NewBinding, { readonly type: "inherit" | "secret_text" }>;

/** What a project's Runtime is bound to, and the label of a Runtime that has all of it. */
export const runtimeSettings = Effect.fnUntraced(function* (
  project: Project,
  { version }: Pick<StoredRuntime, "version">,
  database: string,
) {
  const { edge } = yield* Platform;
  const toEdge = (name: string, entrypoint: string): PlainBinding => ({
    type: "service",
    name,
    service: edge,
    entrypoint,
    props: { project: project.name },
  });
  const bindings: PlainBinding[] = [
    { type: "d1", name: "DB", id: database },
    { type: "r2_bucket", name: "FILES", bucket_name: yield* dataName(project) },
    { type: "images", name: "IMAGES" },
    toEdge("SITE", entrypoints.toSite),
    toEdge("CANDIDATE", entrypoints.toCandidate),
    toEdge("JOBS", entrypoints.jobQueue),
    toEdge("EMAIL", entrypoints.email),
    { type: "plain_text", name: "SITE_ADDRESS", text: yield* siteAddress(project) },
    { type: "plain_text", name: "PAKSHI_VERSION", text: version },
  ];
  const label: RuntimeLabel = {
    project: project.id,
    runtime: version,
    settings: fingerprint([JSON.stringify(bindings)]),
  };
  return { bindings, label };
});

export type RuntimeSettings = Effect.Success<ReturnType<typeof runtimeSettings>>;

/** What the Runtime calls itself. A deployment's requests name the one that must answer. */
export const runtimeVersionOf = ({ runtime, settings }: RuntimeLabel) => `${runtime}-${settings}`;

export const runtimeScript = Effect.fnUntraced(function* (
  project: Project,
  { compatibility, readCode }: StoredRuntime,
  { bindings, label }: RuntimeSettings,
) {
  const secret = (name: "PAKSHI_SECRET" | "PAKSHI_KEY") =>
    Effect.map(
      deriveSecret(name, project),
      (text) => ({ type: "secret_text", name, text }) as const,
    );
  const script: NewScript = {
    main: "worker.js",
    modules: [{ name: "worker.js", type: "application/javascript+module", bytes: yield* readCode }],
    compatibility,
    bindings: [
      ...bindings,
      { type: "json", name: "VERSION", json: { id: runtimeVersionOf(label) } },
      yield* secret("PAKSHI_SECRET"),
      yield* secret("PAKSHI_KEY"),
    ],
    tags: writeRuntimeLabel(label),
  };
  return script;
});
