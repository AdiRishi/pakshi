import { defineConfig } from "tsdown";

/**
 * One file that is the whole Runtime. `@pakshi/cli` ships it, and every site runs the same one. Only the
 * modules that a site added are in a file of their own, beside it.
 */
export default defineConfig({
  entry: { worker: "src/worker.ts" },
  platform: "neutral",
  target: "esnext",
  fixedExtension: false,
  clean: true,
  dts: false,
  minify: true,
  // Libraries keep versions of their own for Workers, such as one that hashes passwords natively. The
  // older ones name their file without conditions, and a neutral platform looks for none by itself.
  inputOptions: {
    resolve: { conditionNames: ["workerd", "import", "default"], mainFields: ["module", "main"] },
  },
  copy: "src/added-modules.js",
  outputOptions: { codeSplitting: false },
  deps: { alwaysBundle: [/./u], neverBundle: [/^cloudflare:/u, /^node:/u, "./added-modules.js"] },
});
