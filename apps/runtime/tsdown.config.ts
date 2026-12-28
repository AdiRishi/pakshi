import { defineConfig } from "tsdown";

/** Only the local Worker includes development controls. */
export default defineConfig(
  ["worker", "local-worker"].map((name) => ({
    entry: { [name]: "src/worker.ts" },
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
    ...(name === "worker" && { copy: "src/added-modules.js" }),
    outputOptions: { codeSplitting: false },
    deps: { alwaysBundle: [/./u], neverBundle: [/^cloudflare:/u, /^node:/u, "./added-modules.js"] },
  })),
);
