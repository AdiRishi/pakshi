import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    r2Buckets: ["MEDIA", "FORM_FILES", "PAYMENT_ATTEMPTS"],
    serviceBindings: { CALLBACK_SITE: "callback-site", CALLBACK_RELAY: "callback-relay" },
    workers: [
      {
        name: "callback-relay",
        compatibilityDate: "2026-09-18",
        modules: true,
        serviceBindings: { SITE: "callback-site" },
        script: `import { WorkerEntrypoint } from "cloudflare:workers";
          export default class Relay extends WorkerEntrypoint {
            async deliver(input) { await this.env.SITE.job(input); }
          }`,
      },
      {
        name: "callback-site",
        compatibilityDate: "2026-09-18",
        modules: true,
        script: `import { WorkerEntrypoint } from "cloudflare:workers";
          export default class Site extends WorkerEntrypoint {
            async job({ checkout, attempt, createIfAbsent }) {
              const values = { bike: "Tourer", note: "Front wheel" };
              const other = await createIfAbsent("repairs", "another-checkout", values);
              if (other.status !== "forbidden") throw new Error("The checkout key was not scoped");
              const result = await createIfAbsent("repairs", checkout.id, values);
              if (result.status !== "saved") throw new Error("Could not create the repair");
              if (attempt === 1) throw new Error("Reply lost after saving");
            }
            async discount({ variantId, quantity }) {
              if (quantity < 10) return null;
              return { percentOff: variantId === "group" ? 15 : 101, label: "Partner" };
            }
          }`,
      },
    ],
  },
});
