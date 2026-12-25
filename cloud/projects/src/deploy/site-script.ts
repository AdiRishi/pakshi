import { extname } from "node:path";

import { entrypoints } from "@repo/cloud-edge/contract";
import { type BuildManifest, fingerprint, isImmutable, uploadAssets } from "@repo/deploy/shared";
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

/** Everything of the site's script except its files for browsers. The candidate has the same. */
export const siteScript = Effect.fnUntraced(function* (
  project: Project,
  { definition, main, compatibility, modules }: BuildManifest,
  label: SiteLabel,
) {
  const { edge } = yield* Platform;
  const read = yield* Effect.forEach(
    modules,
    ({ name, type, hash }) =>
      Effect.map(readFile(project, hash), (bytes) => ({ name, type, bytes })),
    { concurrency: 6 },
  );
  const toEdge = (name: string, entrypoint: string, props: { readonly release?: number } = {}) =>
    ({
      type: "service",
      name,
      service: edge,
      entrypoint,
      props: { project: project.name, ...props },
    }) as const;
  const script: Omit<NewScript, "assets"> = {
    main,
    modules: read.filter(({ name }) => !assetRules.has(name)),
    compatibility,
    bindings: [
      toEdge("PAKSHI", entrypoints.toRuntime, { release: label.release }),
      ...(definition.handlers.workflows.length ? [toEdge("WORKFLOWS", entrypoints.workflows)] : []),
      { type: "assets", name: "ASSETS" },
      { type: "json", name: "VERSION", json: { id: versionOf(label) } },
      {
        type: "secret_text",
        name: "PAKSHI_SECRET",
        text: yield* deriveSecret("PAKSHI_SECRET", project),
      },
    ],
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
  const paths = new Set(assets.map(({ path }) => path));
  const kept = before?.assets.filter((asset) => isImmutable(asset) && !paths.has(asset.path)) ?? [];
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
