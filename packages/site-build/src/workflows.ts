import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { workflowBundle, type WorkflowBundle } from "@repo/release-format";
import { workflowEntry } from "@repo/workflow-protocol/definition";
import { build } from "esbuild";

import { rejectLinks } from "./files.ts";

const directory = "src/workflows";

export function isWorkflowEntry(file: string) {
  return dirname(file) === resolve(directory) && file.endsWith(".ts") && !file.endsWith(".d.ts");
}

/** Builds every file in src/workflows, which must include each one the site declares. */
export async function buildWorkflows(declared: readonly string[]) {
  const workflows: WorkflowBundle[] = [];
  const dependencies = new Set<string>();
  if (existsSync(directory)) {
    rejectLinks(directory);
    for (const file of readdirSync(directory).sort()) {
      const path = resolve(directory, file);
      if (!isWorkflowEntry(path)) continue;
      rejectLinks(path);
      const name = file.slice(0, -3);
      const result = await build({
        absWorkingDir: process.cwd(),
        preserveSymlinks: true,
        stdin: {
          contents: workflowEntry("./" + directory + "/" + file),
          resolveDir: process.cwd(),
        },
        bundle: true,
        format: "esm",
        minify: true,
        platform: "neutral",
        conditions: ["workerd", "worker", "import"],
        mainFields: ["module", "main"],
        external: ["cloudflare:workers"],
        write: false,
        metafile: true,
      });
      const [bundle] = result.outputFiles;
      if (!bundle) throw new Error(`Missing workflow bundle for ${name}.`);
      workflows.push(workflowBundle(name, bundle.contents));
      for (const input of Object.keys(result.metafile.inputs)) {
        if (input !== "<stdin>") dependencies.add(resolve(input));
      }
    }
  }
  for (const name of declared)
    if (!workflows.some((workflow) => workflow.name === name))
      throw new Error(`The site declares the workflow ${name}. Add ${directory}/${name}.ts.`);
  return { workflows, dependencies: [...dependencies] };
}
