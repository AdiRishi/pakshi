import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { packBuild, readBuild, readFiles, runtimeBuildOf } from "@repo/deploy";
import * as Effect from "effect/Effect";
import { build } from "esbuild";

const home = fileURLToPath(new URL("..", import.meta.url));

/** Builds the site of this folder as `pakshi deploy` does, and packs it for Pakshi Cloud. */
export async function buildSite(edition: "one" | "two" | "broken" | "selling") {
  await promisify(execFile)("pnpm", ["build"], {
    cwd: home,
    env: { ...process.env, EDITION: edition },
  });
  const read = readBuild(`${home}/.cloudflare/output/v1`);
  return packBuild(await Effect.runPromise(Effect.provide(read, NodeServices.layer)));
}

/** The same build with an error at the top of its code, before it can answer anything. */
export function breakStart({ manifest, files }: ReturnType<typeof packBuild>) {
  const code = Buffer.from("notDefinedAnywhere();");
  const hash = createHash("sha256").update(code).digest("hex");
  const modules = manifest.modules.map((module) =>
    module.name === manifest.main ? { ...module, hash, size: code.byteLength } : module,
  );
  return { manifest: { ...manifest, modules }, files: new Map([...files, [hash, code]]) };
}

/** Pakshi's Runtime with Studio. The `note` makes another version of both. */
export async function buildRuntime(note: string) {
  const bundle = `${home}/node_modules/@repo/runtime-bundle/dist`;
  const worker = await readFile(`${bundle}/worker.js`);
  const code = Buffer.concat([worker, Buffer.from(`\n// ${note}\n`)]);
  const studio = await Effect.runPromise(
    readFiles(`${bundle}/studio-files`).pipe(Effect.provide(NodeServices.layer)),
  );
  return runtimeBuildOf("0.0.0", code, [
    ...studio,
    { name: `studio/assets/${note}.js`, bytes: Buffer.from(`// ${note}`) },
  ]);
}

/** One of the Workers in `driver` as one file. */
export async function bundleWorker(name: "run" | "front") {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL(`../driver/${name}.ts`, import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    conditions: ["workerd", "import"],
    external: ["cloudflare:*", "node:*"],
  });
  return outputFiles[0]?.text ?? "";
}
