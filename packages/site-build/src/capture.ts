import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";

import { settingPrefix, siteSettingName, type SiteSettings } from "@repo/protocol";
import {
  assetPath,
  refuseExposedSettings,
  sealBuild,
  sourceDirectories,
  sourcePath,
  type BuildFile,
  type ReleaseBuild,
  type WorkflowBundle,
} from "@repo/release-format";
import { loadSiteConfig } from "@repo/site-config";
import * as Schema from "effect/Schema";
import { getExtendsChain } from "get-tsconfig";

import { rejectLinks } from "./files.ts";
import { localValues } from "./local-settings.ts";
import { loadBuild, saveBuild } from "./storage.ts";
import { checkSiteWorker } from "./worker.ts";
import { buildWorkflows } from "./workflows.ts";

const output = ".cloudflare/output/v1/workers/default";
const workerConfig = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.NonEmptyString,
      compatibilityDate: Schema.Literal("2026-12-01"),
      compatibilityFlags: Schema.Tuple([Schema.Literal("nodejs_compat")]),
      env: Schema.StructWithRest(
        Schema.Struct({
          PAKSHI: Schema.Struct({
            type: Schema.Literal("worker"),
            worker: Schema.Literal("pakshi-runtime"),
            exportName: Schema.Literal("SiteApi"),
          }),
        }),
        [
          Schema.Record(
            Schema.String.check(Schema.isPattern(/^(?!PAKSHI$)/u)),
            Schema.Struct({ type: Schema.Literal("secret") }),
          ),
        ],
      ),
      manifest: Schema.Struct({
        type: Schema.Literal("partial"),
        mainModule: Schema.NonEmptyString,
        modules: Schema.Record(Schema.String, Schema.Never),
      }),
    }),
  ),
  { onExcessProperty: "error" },
);

type Kind = "source" | "assets" | "bundle";

function find(root: string, kind: Kind) {
  rejectLinks(root);
  const paths: string[] = [];
  const leftOut: string[] = [];
  function walk(prefix: string) {
    const entries = readdirSync(join(root, prefix), { withFileTypes: true });
    for (const entry of entries) {
      const path = prefix + entry.name;
      if (kind === "source" && !prefix && !sourceDirectories.has(path) && !sourcePath(path)) {
        leftOut.push(entry.isDirectory() ? path + "/" : path);
        continue;
      }
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && !entry.name.startsWith(".")) walk(path + "/");
        continue;
      }
      if (!entry.isFile()) throw new Error(`Expected a regular file at ${path}.`);
      if (kind === "source" && !sourcePath(path)) {
        leftOut.push(path);
        continue;
      }
      if (kind === "assets" && !assetPath(path)) continue;
      if (kind === "bundle" && path.endsWith(".map")) continue;
      paths.push(path);
    }
  }
  walk("");
  return { paths: paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), leftOut };
}

function collect(root: string, kind: Kind) {
  return find(root, kind).paths.map((path): BuildFile => ({
    path,
    bytes: readFileSync(join(root, path)),
  }));
}

const generated = "src/routeTree.gen.ts";
const folders = [...sourceDirectories]
  .filter((name) => name !== "pakshi-packages")
  .map((name) => name + "/")
  .join(", ");
const names =
  "A name that looks private, such as secrets.json, or has a character such as é or & is left out.";

/** Says which of the site's files a build does not save, if there are any. */
export function describeLeftOut() {
  const leftOut = find(".", "source").leftOut.filter(
    (path) => path !== generated && !/^(?:\.|node_modules\/)/u.test(basename(path) + "/"),
  );
  if (!leftOut.length) return null;
  return `The saved build leaves these files out:
${leftOut.map((path) => `  ${path}`).join("\n")}
Keep the site's files in ${folders}. ${names}`;
}

function readOutput(settings: SiteSettings = {}) {
  const file = join(output, "worker.config.json");
  rejectLinks(file);
  const { manifest, env } = workerConfig(readFileSync(file, "utf8"));
  const bound = new Set(Object.keys(env).filter((name) => name !== "PAKSHI"));
  const declared = new Set(Object.keys(settings).map(siteSettingName));
  const prefix = settingPrefix("site");
  const unprefixed = [...bound].find((name) => !name.startsWith(prefix));
  if (unprefixed)
    throw new Error(
      `cloudflare.config.ts lists ${unprefixed}. Name it ${prefix}${unprefixed} there, and declare ${unprefixed} in settings in defineSite.`,
    );
  const missing = [...declared.difference(bound)];
  const unknown = [...bound.difference(declared)];
  if (missing.length)
    throw new Error(
      `Add this to env in cloudflare.config.ts, then build again:\n${missing.map((name) => `  ${name}: bindings.secret(),`).join("\n")}`,
    );
  if (unknown.length)
    throw new Error(
      `cloudflare.config.ts lists settings that pakshi.config.ts does not declare. Remove them, or add them to settings in defineSite:\n${unknown.map((name) => `  ${name.slice(prefix.length)}: "text",`).join("\n")}`,
    );
  return {
    mainModule: manifest.mainModule,
    modules: collect(join(output, "bundle"), "bundle"),
    assets: collect(join(output, "assets"), "assets"),
  };
}

/** Pass the operator's values, if there are any, to refuse a build that contains one. */
export async function captureBuild(
  projectFiles: readonly string[] = [],
  operator: Readonly<Record<string, string>> = {},
) {
  const { runtime, workflows: declared, settings, dependencies } = await loadSiteConfig("build");
  const output = readOutput(settings);
  const source = collect(".", "source");
  const { workflows, dependencies: inputs } = await buildWorkflows(declared);
  const captured = new Set(source.map((file) => file.path));
  const configs = captured.has("tsconfig.json")
    ? getExtendsChain("tsconfig.json").map((entry) => entry.path)
    : [];
  for (const file of [...projectFiles, ...dependencies, ...inputs, ...configs]) {
    const path = relative(".", file).split(sep).join("/");
    if (
      path.split("/").includes("node_modules") ||
      path.startsWith(".cloudflare/types/") ||
      path === generated
    )
      continue;
    if (!captured.has(path))
      throw new Error(
        `The site needs ${path}, but a saved build leaves it out. Keep the site's files in ${folders}. ${names}`,
      );
  }
  const build = sealBuild({
    ...output,
    source,
    config: runtime,
    ...(workflows.length && { workflows }),
    ...(Object.keys(settings).length && { settings }),
  });
  if (build.settings)
    for (const values of [operator, localValues()]) refuseExposedSettings(build, values);
  await checkSiteWorker(build);
  await saveBuild(build);
  return build;
}

export async function loadPreview(): Promise<{
  id: string;
  runtime: ReleaseBuild["config"];
  dependencies: string[];
  workflows: readonly WorkflowBundle[];
  settings: SiteSettings;
}> {
  const { id, config, source, workflows = [], settings } = await loadBuild();
  const output = readOutput(settings);
  if (
    sealBuild({ ...output, source, config, workflows, ...(settings && { settings }) }).id !== id
  ) {
    throw new Error("The preview files have changed. Run pnpm build before starting a preview.");
  }
  return { id, runtime: config, dependencies: [], workflows, settings: settings ?? {} };
}
