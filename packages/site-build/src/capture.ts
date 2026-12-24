import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";

import { settingPrefix, siteSettingName, type SiteSettings } from "@repo/protocol";
import {
  CompatibilityDate,
  countHeaderRules,
  looksPrivate,
  pathProblem,
  refuseExposedSettings,
  sealBuild,
  sourceDirectories,
  sourcePath,
  workerFirstRule,
  type BuildFile,
  type ReleaseBuild,
  type WorkflowBundle,
} from "@repo/release-format";
import { loadSiteConfig } from "@repo/site-config";
import * as Schema from "effect/Schema";
import { getExtendsChain } from "get-tsconfig";
import mime from "mime";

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
      compatibilityDate: CompatibilityDate,
      compatibilityFlags: Schema.Tuple([Schema.Literal("nodejs_compat")]),
      env: Schema.StructWithRest(
        Schema.Struct({
          PAKSHI: Schema.Struct({
            type: Schema.Literal("worker"),
            worker: Schema.Literal("pakshi-runtime"),
            exportName: Schema.Literal("SiteApi"),
          }),
          ASSETS: Schema.optionalKey(Schema.Struct({ type: Schema.Literal("assets") })),
        }),
        [
          Schema.Record(
            Schema.String.check(Schema.isPattern(/^(?!(?:PAKSHI|ASSETS)$)/u)),
            Schema.Struct({ type: Schema.Literal("secret") }),
          ),
        ],
      ),
      assets: Schema.optionalKey(Schema.Struct({ runWorkerFirst: Schema.Array(workerFirstRule) })),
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

/** Tools leave these beside public files. Nobody means to publish them. */
const clutter = new Set([".DS_Store", ".gitignore", ".gitkeep"]);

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
        const skipped = entry.name === "node_modules" || entry.name.startsWith(".");
        if (kind === "assets" || entry.name === ".well-known" || !skipped) walk(path + "/");
        continue;
      }
      if (!entry.isFile()) throw new Error(`Expected a regular file at ${path}.`);
      if (kind === "source" && (!sourcePath(path) || looksPrivate(path))) {
        leftOut.push(path);
        continue;
      }
      if (kind === "assets" && clutter.has(entry.name)) continue;
      // A source map contains the site's code.
      if (kind !== "source" && path.endsWith(".map")) continue;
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

const largestAsset = 25 * 1024 * 1024;
const mostHeaderRules = 100;

/** TypeScript's extensions are also those of a video format. */
const isMedia = (path: string) =>
  /^(?:audio|video)\//u.test(mime.getType(path) ?? "") && !/\.m?ts$/iu.test(path);

/** Cloudflare's rules for the paths that reach the Worker first. A `*` also matches slashes. */
function reachesWorker(path: string, rules: readonly string[]) {
  const matches = (rule: string) => {
    const parts = rule.split("*").map((part) => RegExp.escape(part));
    return new RegExp(`^${parts.join(".*")}$`, "u").test("/" + path);
  };
  return (
    rules.some(matches) && !rules.some((rule) => rule.startsWith("!") && matches(rule.slice(1)))
  );
}

function assetProblem({ path, bytes }: BuildFile, workerFirst: readonly string[]) {
  const problem = pathProblem(path);
  if (problem) return `${problem}.`;
  if (looksPrivate(path)) return "has a name that looks private.";
  // A site keeps its migrations in such files, so only public ones are refused.
  if (/\.sql$/iu.test(path)) return "may be a copy of a database.";
  if (bytes.byteLength > largestAsset) return "is larger than 25 MiB, the most Cloudflare serves.";
  if (isMedia(path) && !reachesWorker(path, workerFirst))
    return `needs "/*${extname(path)}" in assets.runWorkerFirst in cloudflare.config.ts, so that a player can ask for part of it. Then src/worker.ts has to answer with serveFile.`;
  return undefined;
}

/** Everything the site serves as a file, which is `public` and what Vite makes of `src`. */
function collectAssets(workerFirst: readonly string[]) {
  const assets = collect(join(output, "assets"), "assets");
  const problems = assets.flatMap((file) => {
    const problem = assetProblem(file, workerFirst);
    if (!problem) return [];
    const source = join("public", file.path);
    return [`  ${existsSync(source) ? source : file.path} ${problem}`];
  });
  const rules = countHeaderRules(assets);
  if (rules > mostHeaderRules)
    problems.push(
      `  public/_headers needs ${rules} rules, with one for the content type of each kind of file. Cloudflare reads only ${mostHeaderRules}.`,
    );
  if (problems.length)
    throw new Error(`These files can't go online as they are:\n${problems.join("\n")}`);
  return assets;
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
  const { manifest, env, assets, compatibilityDate } = workerConfig(readFileSync(file, "utf8"));
  const workerFirst = assets?.runWorkerFirst ?? [];
  const bound = new Set(Object.keys(env).filter((name) => name !== "PAKSHI" && name !== "ASSETS"));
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
    compatibilityDate,
    mainModule: manifest.mainModule,
    modules: collect(join(output, "bundle"), "bundle"),
    assets: collectAssets(workerFirst),
    workerFirst,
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
