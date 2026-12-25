import { defineConfig } from "tsdown";

/** Only what is a program of its own stays outside, so that installing this brings little else. */
export default defineConfig({
  entry: { index: "src/index.ts", vite: "src/vite.ts" },
  platform: "node",
  target: "node24",
  fixedExtension: false,
  clean: true,
  dts: { entry: ["src/vite.ts"] },
  deps: {
    alwaysBundle: [/./u],
    neverBundle: ["@cloudflare/vite-plugin", "@cloudflare/vitest-plugin", "miniflare", "vite"],
    onlyBundle: false,
  },
});
