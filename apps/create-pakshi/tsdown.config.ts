import { defineConfig } from "tsdown";

export default defineConfig({
  entry: "src/index.ts",
  platform: "node",
  target: "node26",
  fixedExtension: false,
  clean: true,
});
