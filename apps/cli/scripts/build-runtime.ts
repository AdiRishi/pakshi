import { fileURLToPath } from "node:url";

import { sharedPackages } from "@repo/runtime-assembly";
import { build } from "esbuild";

await build({
  entryPoints: [fileURLToPath(import.meta.resolve("@repo/runtime-worker"))],
  outfile: "dist/runtime.mjs",
  bundle: true,
  platform: "neutral",
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker"],
  format: "esm",
  external: [
    "cloudflare:*",
    "node:*",
    // Assembly adds these, so the Runtime and its modules share one copy.
    ...sharedPackages.flatMap((name) => [name, name + "/*"]),
  ],
});
