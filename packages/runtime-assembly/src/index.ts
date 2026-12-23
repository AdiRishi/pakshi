import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { RuntimeConfig } from "@repo/module-plan";
import * as Schema from "effect/Schema";
import { build } from "esbuild";

import { checkRuntime } from "./simulated.js";
export { initializeRuntime, simulatedWorker } from "./simulated.js";

const readCatalogue = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NonEmptyString)),
);

/** A build can select a version. Only the host supplies its entry point. */
export async function assembleRuntime(
  source: string,
  config: RuntimeConfig,
  catalogue: string | undefined,
) {
  if (!config.extensions) return source;
  if (!catalogue) throw new Error("Set PAKSHI_CATALOGUE to a trusted module catalogue.");
  const approved = readCatalogue(await readFile(catalogue, "utf8"));
  const imports = config.extensions.map(({ name, version }, index) => {
    const key = name + "@" + version;
    const file = approved[key];
    if (!file) throw new Error(`The host has not approved ${key}.`);
    const path = resolve(dirname(catalogue), file);
    return `import module${index} from ${JSON.stringify(path)};
SiteApi.catalogue.install(module${index});`;
  });
  const result = await build({
    stdin: {
      contents: `import { SiteApi } from "pakshi:runtime";
export { default } from "pakshi:runtime";
export * from "pakshi:runtime";
${imports.join("\n")}`,
      resolveDir: dirname(resolve(catalogue)),
    },
    plugins: [
      {
        name: "pakshi-runtime",
        setup(plugin) {
          plugin.onResolve({ filter: /^pakshi:runtime$/ }, () => ({
            path: "runtime.mjs",
            namespace: "pakshi",
          }));
          plugin.onLoad({ filter: /.*/, namespace: "pakshi" }, () => ({ contents: source }));
        },
      },
    ],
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
  catalogue: string | undefined,
) {
  const bundle = await assembleRuntime(source, config, catalogue);
  if (config.extensions) await checkRuntime(bundle, config);
  return bundle;
}
