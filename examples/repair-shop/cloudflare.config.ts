import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "pakshi-site",
    entrypoint: "./src/worker.ts",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    // Cloudflare can't send part of a file, so src/worker.ts answers for audio and video.
    assets: {
      runWorkerFirst: ["/*.mp3", "/*.m4a", "/*.ogg", "/*.wav", "/*.mp4", "/*.webm", "/*.mov"],
    },
    env: {
      ASSETS: bindings.assets(),
      PAKSHI: bindings.worker({
        worker: "pakshi-runtime",
        exportName: "SiteApi",
      }),
    },
  },
});
