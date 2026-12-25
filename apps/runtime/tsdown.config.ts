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
  deps: { alwaysBundle: [/./u], neverBundle: [/^cloudflare:/u, /^node:/u] },
});
