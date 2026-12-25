import { extname } from "node:path";

import { entrypoints } from "@repo/cloud-edge/names";
import {
  type BuildManifest,
  filesToKeep,
  fingerprint,
  siteBindings,
  uploadAssets,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { type NewScript, pathOf, type Script } from "../account/scripts.ts";
import { readFile } from "../builds/store.ts";
import { deriveSecret, Platform, type Project } from "../platform.ts";
import { type SiteLabel, writeSiteLabel } from "./labels.ts";

/** Cloudflare applies them to the files for browsers. The build has them among its code. */
const assetRules = new Set(["_headers", "_redirects"]);

/** What the site says when a test asks which version answers. */
export const versionOf = ({ release, build }: Pick<SiteLabel, "release" | "build">) =>
  `${release}-${build}`;

/** What a project's site is bound to, and a hash of it that a script with all of it has. */
export const siteSettingsOf = Effect.fnUntraced(function* (
  project: Project,
  { definition }: BuildManifest,
) {
  const { edge } = yield* Platform;
  const secret = yield* deriveSecret("PAKSHI_SECRET", project);
  const toEdge = (entrypoint: string, props: { readonly release?: number } = {}) =>
    ({
      type: "service",
      service: edge,
      entrypoint,
      props: { project: project.name, ...props },
    }) as const;
  const bindingsOf = (release: number, version: string) =>
    siteBindings(definition, {
      PAKSHI: toEdge(entrypoints.toRuntime, { release }),
      WORKFLOWS: toEdge(entrypoints.workflows),
      VERSION: { type: "json", json: { id: version } },
      PAKSHI_SECRET: { type: "secret_text", text: secret },
    });
  return { bindingsOf, settings: fingerprint([JSON.stringify(bindingsOf(0, ""))]) };
});
export type SiteSettings = Effect.Success<ReturnType<typeof siteSettingsOf>>;

/** Everything of the site's script except its files for browsers. The candidate has the same. */
export const siteScript = Effect.fnUntraced(function* (
  project: Project,
  { main, compatibility, modules }: BuildManifest,
  { bindingsOf }: SiteSettings,
  label: SiteLabel,
) {
  const read = yield* Effect.forEach(
    modules,
    ({ name, type, hash }) =>
      Effect.map(readFile(project, hash), (bytes) => ({ name, type, bytes })),
    { concurrency: 6 },
  );
  const script: Omit<NewScript, "assets"> = {
    main,
    modules: read.filter(({ name }) => !assetRules.has(name)),
    compatibility,
    bindings: bindingsOf(label.release, versionOf(label)),
    tags: writeSiteLabel(label),
  };
  const rules = Object.fromEntries(
    read
      .filter(({ name }) => assetRules.has(name))
      .map(({ name, bytes }) => [name, new TextDecoder().decode(bytes)]),
  );
  return { script, rules };
});

/**
 * Gives Cloudflare the files for browsers that a script doesn't have yet. Pages of the release
 * before can still be open, and they ask for its scripts later.
 */
export const uploadFiles = Effect.fnUntraced(function* (
  project: Project,
  script: Script,
  { assets }: BuildManifest,
  before: BuildManifest | null,
) {
  const kept = before ? filesToKeep(before.assets, assets) : [];
  const { proof } = yield* uploadAssets(
    { name: script.name, path: pathOf(script) },
    [...assets, ...kept].map(({ path, hash, size }) => ({
      path,
      size,
      // Cloudflare believes whatever hash it gets, so two projects must never have the same one.
      hash: fingerprint([project.id, hash, extname(path)]),
      read: readFile(project, hash),
    })),
  );
  return proof;
});
