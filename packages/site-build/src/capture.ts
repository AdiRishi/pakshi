import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import {
  assetPath,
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
import { loadBuild, saveBuild } from "./storage.ts";
import { buildWorkflows } from "./workflows.ts";

const output = ".cloudflare/output/v1/workers/default";
const workerConfig = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.NonEmptyString,
      compatibilityDate: Schema.Literal("2026-12-01"),
      compatibilityFlags: Schema.Tuple([Schema.Literal("nodejs_compat")]),
      env: Schema.Struct({
        PAKSHI: Schema.Struct({
          type: Schema.Literal("worker"),
          worker: Schema.Literal("pakshi-runtime"),
          exportName: Schema.Literal("SiteApi"),
        }),
      }),
      manifest: Schema.Struct({
        type: Schema.Literal("partial"),
        mainModule: Schema.NonEmptyString,
        modules: Schema.Record(Schema.String, Schema.Never),
      }),
    }),
  ),
  { onExcessProperty: "error" },
);

function collect(root: string, kind: "source" | "assets" | "bundle") {
  rejectLinks(root);
  const files: BuildFile[] = [];
  function walk(prefix: string) {
    const entries = readdirSync(join(root, prefix), { withFileTypes: true });
    for (const entry of entries) {
      const path = prefix + entry.name;
      if (kind === "source" && !prefix && !sourceDirectories.has(path) && !sourcePath(path))
        continue;
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && !entry.name.startsWith(".")) walk(path + "/");
        continue;
      }
      if (!entry.isFile()) throw new Error(`Expected a regular file at ${path}.`);
      if (kind === "source" && !sourcePath(path)) continue;
      if (kind === "assets" && !assetPath(path)) continue;
      if (kind === "bundle" && path.endsWith(".map")) continue;
      files.push({ path, bytes: readFileSync(join(root, path)) });
    }
  }
  walk("");
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function readOutput() {
  const settings = join(output, "worker.config.json");
  rejectLinks(settings);
  const { manifest } = workerConfig(readFileSync(settings, "utf8"));
  return {
    mainModule: manifest.mainModule,
    modules: collect(join(output, "bundle"), "bundle"),
    assets: collect(join(output, "assets"), "assets"),
  };
}

export async function captureBuild(projectFiles: readonly string[] = []) {
  const output = readOutput();
  const source = collect(".", "source");
  const { runtime, workflows: declared, dependencies } = await loadSiteConfig("build");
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
      path === "src/routeTree.gen.ts"
    )
      continue;
    if (!captured.has(path))
      throw new Error(
        `The source snapshot excludes ${path}. Move site code under src/ or lib/ and keep private settings out of imports.`,
      );
  }
  const build = sealBuild({
    ...output,
    source,
    config: runtime,
    ...(workflows.length && { workflows }),
  });
  await saveBuild(build);
  return build;
}

export async function loadPreview(): Promise<{
  id: string;
  runtime: ReleaseBuild["config"];
  dependencies: string[];
  workflows: readonly WorkflowBundle[];
}> {
  const { id, config, source, workflows = [] } = await loadBuild();
  if (sealBuild({ ...readOutput(), source, config, workflows }).id !== id) {
    throw new Error("The preview files have changed. Run pnpm build before starting a preview.");
  }
  return { id, runtime: config, dependencies: [], workflows };
}
