import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "abhyas-build",
    entrypoint: "./src/worker.ts",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    env: { PAKSHI: bindings.worker({ worker: "unassigned-runtime" }) },
  },
})
