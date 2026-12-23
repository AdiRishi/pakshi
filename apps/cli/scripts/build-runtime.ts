import { fileURLToPath } from "node:url";

import { build } from "esbuild";

await build({
  entryPoints: [fileURLToPath(import.meta.resolve("@repo/runtime-worker"))],
  outfile: "dist/runtime.mjs",
  bundle: true,
  platform: "neutral",
  conditions: ["workerd", "worker"],
  format: "esm",
  external: ["cloudflare:*", "node:*"],
});
