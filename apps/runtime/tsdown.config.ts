import { fileURLToPath } from "node:url";

import { defineConfig } from "tsdown";

/** Only the local Worker includes development controls. */
export default defineConfig(
  ["worker", "local-worker", "visits-worker"].map((name) => ({
    entry: {
      [name]:
        name === "visits-worker"
          ? fileURLToPath(import.meta.resolve("@repo/visits/worker"))
          : "src/worker.ts",
    },
    define: {
      LOCAL_BUILD: String(name === "local-worker"),
      "process.env.NODE_ENV": '"production"',
    },
    treeshake: {
      moduleSideEffects: [
        { test: /\/(?:routes\/simulation|simulation\/clock)\.ts$/u, sideEffects: false },
      ],
    },
    platform: "neutral",
    target: "esnext",
    fixedExtension: false,
    clean: false,
    dts: false,
    minify: true,
    // Libraries keep versions of their own for Workers, such as one that hashes passwords natively. The
    // older ones name their file without conditions, and a neutral platform looks for none by itself.
    inputOptions: {
      resolve: { conditionNames: ["workerd", "import", "default"], mainFields: ["module", "main"] },
    },
    ...(name === "worker" && {
      copy: [
        "src/added-modules.js",
        "src/runtime-capabilities.json",
        "node_modules/@repo/visits/stream.json",
      ],
    }),
    outputOptions: { codeSplitting: false },
    deps: { alwaysBundle: [/./u], neverBundle: [/^cloudflare:/u, /^node:/u, "./added-modules.js"] },
  })),
);
