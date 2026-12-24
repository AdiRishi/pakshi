import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Module, RuntimeConfig } from "@repo/module-plan";
import * as Schema from "effect/Schema";
import { build, type Plugin } from "esbuild";

import { checkRuntime, type Providers } from "./simulated.js";
export { initializeRuntime, simulatedWorker } from "./simulated.js";

const readCatalogue = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NonEmptyString)),
);

export interface ModuleSource {
  /** Lists the only modules this host allows, by ID. Pakshi's own are always allowed. */
  readonly catalogue?: string | undefined;
  /** Without a catalogue, the site project supplies its modules. */
  readonly project?: string | undefined;
}

/** Pakshi's own modules come with the installed CLI. */
function ownModule(runtime: string) {
  if (!runtime.startsWith("@pakshi/")) return;
  return fileURLToPath(import.meta.resolve(runtime));
}

function projectModule({ id, runtime }: Module, project: string) {
  if (runtime.startsWith(".")) return resolve(project, runtime);
  try {
    return createRequire(resolve(project, "package.json")).resolve(runtime);
  } catch (cause) {
    throw new Error(`Install ${runtime} in this project. It implements the ${id} module.`, {
      cause,
    });
  }
}

async function locate(modules: readonly Module[], { catalogue, project = "." }: ModuleSource) {
  const others = modules.some(({ runtime }) => !ownModule(runtime));
  const approved =
    catalogue && others ? readCatalogue(await readFile(catalogue, "utf8")) : undefined;
  return modules.map((module) => {
    const own = ownModule(module.runtime);
    if (own) return own;
    if (!approved || !catalogue) return projectModule(module, project);
    const file = Object.hasOwn(approved, module.id) ? approved[module.id] : undefined;
    if (!file) throw new Error(`The host has not approved the ${module.id} module.`);
    return resolve(dirname(catalogue), file);
  });
}

/** Every module must share one copy of these with the Runtime. */
export const sharedPackages = ["effect", "drizzle-orm", "@pakshi/runtime"];

function shared(source: string): Plugin {
  const packages = sharedPackages.join("|");
  return {
    name: "pakshi-runtime",
    setup(plugin) {
      plugin.onResolve({ filter: /^pakshi:runtime$/ }, () => ({
        path: "runtime.mjs",
        namespace: "pakshi",
      }));
      plugin.onLoad({ filter: /.*/, namespace: "pakshi" }, () => ({
        contents: source,
        resolveDir: dirname(fileURLToPath(import.meta.url)),
      }));
      plugin.onResolve({ filter: new RegExp(`^(?:${packages})(?:/.*)?$`) }, ({ path }) => ({
        path: fileURLToPath(import.meta.resolve(path)),
      }));
    },
  };
}

/** Bundles the Runtime with the modules this release uses. */
export async function assembleRuntime(
  source: string,
  { modules = [] }: RuntimeConfig,
  from: ModuleSource = {},
) {
  const files = await locate(modules, from);
  const imports = files.map(
    (file, index) => `import module${index} from ${JSON.stringify(file)};
install(module${index});`,
  );
  const result = await build({
    stdin: {
      contents: `import { install } from "pakshi:runtime";
export { default, SiteApi, WorkflowOperations } from "pakshi:runtime";
${imports.join("\n")}`,
      resolveDir: process.cwd(),
    },
    plugins: [shared(source)],
    bundle: true,
    // Both source comments and generated identifiers can contain local paths.
    minifyWhitespace: true,
    minifyIdentifiers: true,
    platform: "neutral",
    conditions: ["workerd", "worker", "import"],
    mainFields: ["module", "main"],
    format: "esm",
    external: ["cloudflare:*", "node:*"],
    write: false,
  });
  const [bundle] = result.outputFiles;
  if (!bundle) throw new Error("Missing assembled Runtime.");
  return bundle.text;
}

export async function deploymentRuntime(
  source: string,
  config: RuntimeConfig,
  providers: Providers,
  from: ModuleSource = {},
) {
  const bundle = await assembleRuntime(source, config, from);
  if (config.modules) await checkRuntime(bundle, config, providers);
  return bundle;
}
