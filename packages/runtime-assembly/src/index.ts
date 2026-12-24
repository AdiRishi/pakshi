import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Module, RuntimeConfig } from "@repo/module-plan";
import * as Schema from "effect/Schema";
import { build, type BuildOptions, type Plugin } from "esbuild";

import { checkRuntime, type Providers } from "./simulated.js";
export {
  checkRuntime,
  initializeRuntime,
  runtimeOnlySettings,
  simulatedWorker,
  type Providers,
} from "./simulated.js";

const readCatalogue = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NonEmptyString)),
);

export interface ModuleSource {
  /** Lists the only modules this host allows, by ID. Pakshi's own are always allowed. */
  readonly catalogue?: string | undefined;
  /** Without a catalogue, the site project supplies its modules. */
  readonly project?: string | undefined;
}

/**
 * Pakshi's own modules come with the installed CLI. The whole name counts, because a longer one,
 * such as `@pakshi/../seats.js`, can lead to any file.
 */
export function isOwnModule({ runtime }: Module) {
  return /^@pakshi\/[a-z0-9-]+-runtime$/u.test(runtime);
}

/** Refuses a site that Pakshi Cloud can't run. Its modules share a machine with the host's keys. */
export function requireOwnModules({ modules = [] }: RuntimeConfig) {
  const foreign = modules.find((module) => !isOwnModule(module));
  if (foreign)
    throw new Error(
      `Pakshi Cloud only runs Pakshi's own modules, and ${foreign.id} is not one of them. Remove it, or deploy to your own Cloudflare account.`,
    );
}

function ownModule({ id, runtime }: Module) {
  try {
    return fileURLToPath(import.meta.resolve(runtime));
  } catch {
    throw new Error(
      `The ${id} module needs a newer version of Pakshi than the one that runs this deployment. Update @pakshi/cli. On Pakshi Cloud, ask the operator to update it.`,
    );
  }
}

/** The project does not have the module's code. A host can still supply it. */
export class MissingModule extends Error {}

function projectModule({ id, runtime }: Module, project: string) {
  if (runtime.startsWith(".")) return resolve(project, runtime);
  try {
    return createRequire(resolve(project, "package.json")).resolve(runtime);
  } catch (cause) {
    throw new MissingModule(`Install ${runtime} in this project. It implements the ${id} module.`, {
      cause,
    });
  }
}

async function locate(modules: readonly Module[], { catalogue, project = "." }: ModuleSource) {
  const approved =
    catalogue && !modules.every(isOwnModule)
      ? readCatalogue(await readFile(catalogue, "utf8"))
      : undefined;
  return modules.map((module) => {
    if (isOwnModule(module)) return ownModule(module);
    if (!approved || !catalogue) return projectModule(module, project);
    const file = Object.hasOwn(approved, module.id) ? approved[module.id] : undefined;
    if (!file) throw new Error(`The host has not approved the ${module.id} module.`);
    return resolve(dirname(catalogue), file);
  });
}

/** Every module must share one copy of these with the Runtime. */
export const sharedPackages = ["effect", "drizzle-orm", "@pakshi/runtime"];

const output = {
  bundle: true,
  // Both source comments and generated identifiers can contain local paths.
  minifyWhitespace: true,
  minifyIdentifiers: true,
  platform: "neutral",
  conditions: ["workerd", "worker", "import"],
  mainFields: ["module", "main"],
  format: "esm",
  write: false,
  // A compiled module can keep an import that it uses nothing from. Leaving it out is right.
  logOverride: { "ignored-bare-import": "silent" },
} satisfies BuildOptions;
const platform = ["cloudflare:*", "node:*"];

async function bundle(options: BuildOptions) {
  const { outputFiles } = await build({ ...options, ...output });
  const [file] = outputFiles;
  if (!file) throw new Error("Missing assembled Runtime.");
  return file.text;
}

/** The code of each module by ID, without the packages that it shares with the Runtime. */
export async function bundleModules(modules: readonly Module[], from: ModuleSource = {}) {
  const files = await locate(modules, from);
  return new Map(
    await Promise.all(
      modules.map(async ({ id }, index) => {
        const code = await bundle({
          entryPoints: files.slice(index, index + 1),
          external: [...platform, ...sharedPackages],
        });
        return [id, code] as const;
      }),
    ),
  );
}

function supply(code: ReadonlyMap<string, string>): Plugin {
  const packages = sharedPackages.join("|");
  return {
    name: "pakshi-runtime",
    setup(plugin) {
      plugin.onResolve({ filter: /^pakshi:/ }, ({ path }) => ({ path, namespace: "pakshi" }));
      plugin.onLoad({ filter: /.*/, namespace: "pakshi" }, ({ path }) => {
        const contents = code.get(path);
        return contents === undefined
          ? undefined
          : { contents, resolveDir: dirname(fileURLToPath(import.meta.url)) };
      });
      plugin.onResolve({ filter: new RegExp(`^(?:${packages})(?:/.*)?$`) }, ({ path }) => ({
        path: fileURLToPath(import.meta.resolve(path)),
      }));
    },
  };
}

/** Joins the Runtime and its modules into one Worker. */
export function linkRuntime(source: string, modules: ReadonlyMap<string, string>) {
  const ids = [...modules.keys()].sort();
  const imports = ids.map(
    (id, index) => `import module${index} from "pakshi:module/${id}";
install(module${index});`,
  );
  return bundle({
    stdin: {
      contents: `import { install } from "pakshi:runtime";
export { default, SiteApi, WorkflowOperations } from "pakshi:runtime";
${imports.join("\n")}`,
      resolveDir: process.cwd(),
    },
    plugins: [
      supply(
        new Map([
          ["pakshi:runtime", source],
          ...Array.from(modules, ([id, code]) => ["pakshi:module/" + id, code] as const),
        ]),
      ),
    ],
    external: platform,
  });
}

/** Bundles the Runtime with the modules this release uses. */
export async function assembleRuntime(
  source: string,
  { modules = [] }: RuntimeConfig,
  from: ModuleSource = {},
) {
  return linkRuntime(source, await bundleModules(modules, from));
}

export async function deploymentRuntime(
  source: string,
  config: RuntimeConfig,
  providers: Providers,
  from: ModuleSource = {},
) {
  const runtime = await assembleRuntime(source, config, from);
  if (config.modules) await checkRuntime(runtime, config, providers);
  return runtime;
}
