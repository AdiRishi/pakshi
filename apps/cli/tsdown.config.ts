import { defineConfig } from "tsdown";

/** Everything is in the package, so that installing it brings nothing else. */
export default defineConfig({
  entry: { index: "src/index.ts" },
  platform: "node",
  target: "node24",
  fixedExtension: false,
  clean: true,
  dts: false,
  deps: { alwaysBundle: [/./u], onlyBundle: false },
});
