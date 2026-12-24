import { fileURLToPath } from "node:url";

import { build } from "esbuild";

export async function bundle(entry: string, external: readonly string[] = []) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../../../../" + entry, import.meta.url))],
    platform: "neutral",
    mainFields: ["module", "main"],
    bundle: true,
    write: false,
    conditions: ["workerd", "worker", "import"],
    external: ["cloudflare:*", "node:*", ...external],
    format: "esm",
    target: "es2023",
  });
  const [file] = result.outputFiles;
  if (!file) throw new Error("Worker bundle missing");
  return file.text;
}
