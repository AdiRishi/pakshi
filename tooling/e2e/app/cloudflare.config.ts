import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "tidewater",
    entrypoint: "./src/worker.ts",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      PIER_KEY: bindings.text("a secret of the test"),
      NOTES: bindings.kv({ id: "notes" }),
      COUNTER: bindings.durableObject({ worker: "tidewater", exportName: "Counter" }),
      LETTERS: bindings.queue({ name: "tidewater-letters" }),
      PAKSHI: bindings.worker({ worker: "tidewater-runtime", props: { door: "site" } }),
    },
    exports: { Counter: exports.durableObject({ storage: "sqlite" }) },
    triggers: [
      triggers.queue({ name: "tidewater-letters", maxBatchTimeout: 0 }),
      triggers.scheduled({ schedule: "0 3 * * *" }),
    ],
  },
});
