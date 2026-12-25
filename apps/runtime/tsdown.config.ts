import { defineConfig } from "tsdown";

/** One file that is the whole Runtime. `@pakshi/cli` ships it, and every site runs the same one. */
export default defineConfig({
  entry: { worker: "src/worker.ts" },
  platform: "neutral",
  target: "esnext",
  fixedExtension: false,
  clean: true,
  dts: false,
  minify: true,
  // Libraries keep versions of their own for Workers, such as one that hashes passwords natively.
  inputOptions: { resolve: { conditionNames: ["workerd", "import", "default"] } },
  outputOptions: { codeSplitting: false },
  deps: { alwaysBundle: [/./u], neverBundle: [/^cloudflare:/u, /^node:/u] },
});
